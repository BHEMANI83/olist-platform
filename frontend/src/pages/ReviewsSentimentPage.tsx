import React, { useEffect, useState } from 'react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts'
import { Sparkles, MessageSquareQuote, Send } from 'lucide-react'
import { SectionCard, ChartTooltipStyle, PhaseBadge } from '../components/SectionCard'
import { apiFetch } from '../services/api'
import { formatMonthShort, formatNumber } from '../utils/format'

interface ReviewsResponse {
  model: {
    runId: string | null
    algorithm: string | null
    metrics: {
      macro_f1?: number
      negative_recall?: number
      baseline_macro_f1?: number
      train_reviews?: number
      test_reviews?: number
    }
  }
  totalScoredReviews: number
  avgScore: number
  totals: { positive: number; neutral: number; negative: number }
  scoreDistribution: Array<{ score: number; count: number }>
  trend: Array<{ month: string; positive: number; neutral: number; negative: number; total: number; avgScore: number }>
  themes: Array<{
    theme: string
    description: string
    count: number
    shareOfNegComments: number
    examples: Array<{
      score: number
      date: string
      category: string
      state: string
      confidence: number
      message: string
    }>
  }>
}

interface LiveAnalyzeResult {
  sentiment: string
  confidence: number
  probabilities: Record<string, number>
  themes: string[]
  model: string
}

export const ReviewsSentimentPage: React.FC<{ refreshKey: number }> = ({ refreshKey }) => {
  const [data, setData] = useState<ReviewsResponse | null>(null)
  const [selectedTheme, setSelectedTheme] = useState<string | null>(null)
  const [liveText, setLiveText] = useState('O produto chegou atrasado e com a caixa amassada.')
  const [liveResult, setLiveResult] = useState<LiveAnalyzeResult | null>(null)
  const [analyzing, setAnalyzing] = useState(false)

  useEffect(() => {
    apiFetch<ReviewsResponse>('/api/reviews')
      .then((res) => {
        setData(res)
        if (!selectedTheme && res.themes.length > 0) {
          setSelectedTheme(res.themes[0].theme)
        }
      })
      .catch(() => {})
  }, [refreshKey])

  const runLiveAnalyze = async () => {
    if (!liveText.trim()) return
    setAnalyzing(true)
    try {
      const res = await apiFetch<LiveAnalyzeResult>('/api/ai/analyze-review', {
        method: 'POST',
        body: JSON.stringify({ text: liveText }),
      })
      setLiveResult(res)
    } finally {
      setAnalyzing(false)
    }
  }

  const total = data?.totalScoredReviews || 1
  const activeTheme = data?.themes.find((t) => t.theme === selectedTheme) ?? data?.themes[0]

  const trendData = (data?.trend ?? []).map((t) => ({
    label: formatMonthShort(t.month),
    positive: t.positive,
    neutral: t.neutral,
    negative: t.negative,
  }))

  return (
    <div className="space-y-5">
      {/* Row 1: Stacked Sentiment Trend + Sentiment Distribution Bars (bottom-right reference style) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="Sentiment Trend Over Time"
          subtitle={`NLP model (text only, score excluded): Macro F1 ${data?.model.metrics.macro_f1 ?? '—'} · Neg Recall ${data?.model.metrics.negative_recall ?? '—'}`}
          className="xl:col-span-8"
          right={<PhaseBadge label={data?.model.algorithm ?? 'TF-IDF + LR'} tone="live" />}
        >
          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#7c849e', fontSize: 10.5 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => formatNumber(v, true)} tick={{ fill: '#7c849e', fontSize: 10.5 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={ChartTooltipStyle} />
                <Area type="monotone" dataKey="positive" stackId="1" stroke="#2dd4bf" fill="rgba(45, 212, 191, 0.45)" name="Positive" />
                <Area type="monotone" dataKey="neutral" stackId="1" stroke="#a78bfa" fill="rgba(167, 139, 250, 0.42)" name="Neutral" />
                <Area type="monotone" dataKey="negative" stackId="1" stroke="#f43f5e" fill="rgba(244, 63, 94, 0.55)" name="Negative" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="Sentiment Breakdown"
          subtitle={`${formatNumber(data?.totalScoredReviews ?? 0)} reviews with text scored`}
          className="xl:col-span-4"
        >
          <div className="space-y-4 pt-2">
            {[
              { label: 'Positive', value: data?.totals.positive ?? 0, color: '#2dd4bf' },
              { label: 'Neutral', value: data?.totals.neutral ?? 0, color: '#a78bfa' },
              { label: 'Negative', value: data?.totals.negative ?? 0, color: '#f43f5e' },
            ].map((item) => {
              const pct = (item.value / total) * 100
              return (
                <div key={item.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12.5px]">
                    <span className="font-medium text-white">{item.label}</span>
                    <span className="tabular-nums text-[#c7cde0]">
                      {formatNumber(item.value)}{' '}
                      <span className="text-[#6f7792]">({pct.toFixed(1)}%)</span>
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${pct}%`, background: item.color }}
                    />
                  </div>
                </div>
              )
            })}

            <div className="mt-4 rounded-lg border border-white/[0.07] bg-white/[0.02] p-3 text-[11.5px] text-[#9aa1b8]">
              <div>
                Holdout Macro F1:{' '}
                <strong className="text-emerald-300">{data?.model.metrics.macro_f1 ?? '—'}</strong>{' '}
                (baseline: {data?.model.metrics.baseline_macro_f1 ?? '—'})
              </div>
              <div className="mt-1">
                Negative Recall:{' '}
                <strong className="text-sky-300">{data?.model.metrics.negative_recall ?? '—'}</strong>
              </div>
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Row 2: Complaint Theme Cards + Real Review Quotations */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="Complaint Themes"
          subtitle="Click a theme to inspect real Portuguese customer quotes"
          className="xl:col-span-5"
        >
          <div className="space-y-2.5">
            {(data?.themes ?? []).map((t) => {
              const active = activeTheme?.theme === t.theme
              return (
                <button
                  key={t.theme}
                  onClick={() => setSelectedTheme(t.theme)}
                  className={`w-full rounded-xl border p-3.5 text-left transition ${
                    active
                      ? 'border-violet-500/50 bg-violet-500/12'
                      : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-white">{t.theme}</span>
                    <span className="tabular-nums rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
                      {formatNumber(t.count)} ({t.shareOfNegComments}%)
                    </span>
                  </div>
                  <p className="mt-1 text-[11.5px] text-[#7c849e]">{t.description}</p>
                </button>
              )
            })}
          </div>
        </SectionCard>

        <SectionCard
          title={activeTheme ? `Quotations — ${activeTheme.theme}` : 'Example Reviews'}
          subtitle={activeTheme?.description ?? 'Real reviews extracted from ml_review_insights'}
          className="xl:col-span-7"
        >
          <div className="space-y-3">
            {(activeTheme?.examples ?? []).map((ex, i) => (
              <div
                key={i}
                className="rounded-xl border border-white/[0.07] bg-[#0d0f18] p-4"
              >
                <div className="flex items-start gap-2.5">
                  <MessageSquareQuote className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <p className="text-[12.5px] leading-relaxed text-[#e2e6f5]">"{ex.message}"</p>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[10.5px] text-[#7c849e]">
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-300">
                    ★ {ex.score}/5
                  </span>
                  <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[#c7cde0]">
                    {ex.category}
                  </span>
                  <span>{ex.state}</span>
                  <span>·</span>
                  <span>{ex.date}</span>
                  <span>·</span>
                  <span>NLP conf: {(ex.confidence * 100).toFixed(0)}%</span>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      {/* Row 3: Live AI Review Sentiment & Theme Scorer */}
      <SectionCard
        title="Live AI Review Analyzer"
        subtitle="Test the trained TF-IDF + LogisticRegression model in real time (Portuguese or English)"
        variant="insight"
        right={<Sparkles className="h-4 w-4 text-violet-300" />}
      >
        <div className="flex flex-col gap-3 md:flex-row">
          <input
            type="text"
            value={liveText}
            onChange={(e) => setLiveText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && runLiveAnalyze()}
            placeholder="Type a customer review in Portuguese or English..."
            className="flex-1 rounded-lg border border-white/[0.12] bg-[#0b0c13] px-3.5 py-2.5 text-[13px] text-white outline-none focus:border-violet-400"
          />
          <button
            onClick={runLiveAnalyze}
            disabled={analyzing}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-5 py-2.5 text-[13px] font-medium text-white transition hover:bg-violet-500 disabled:opacity-60"
          >
            <Send className="h-3.5 w-3.5" />
            {analyzing ? 'Scoring...' : 'Analyze Review'}
          </button>
        </div>

        {liveResult && (
          <div className="mt-4 flex flex-wrap items-center gap-4 rounded-lg border border-white/[0.08] bg-[#0b0c13]/80 p-3.5 text-[12.5px]">
            <div>
              <span className="text-[#7c849e]">Predicted Sentiment: </span>
              <span
                className={`ml-1 rounded-full px-2.5 py-0.5 font-semibold capitalize ${
                  liveResult.sentiment === 'positive'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : liveResult.sentiment === 'negative'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-violet-500/20 text-violet-200'
                }`}
              >
                {liveResult.sentiment} ({(liveResult.confidence * 100).toFixed(1)}%)
              </span>
            </div>
            <div>
              <span className="text-[#7c849e]">Themes: </span>
              {liveResult.themes.map((th) => (
                <span
                  key={th}
                  className="mr-1.5 rounded bg-white/[0.07] px-2 py-0.5 text-[11px] text-[#e2e6f5]"
                >
                  {th}
                </span>
              ))}
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  )
}
