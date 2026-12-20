import React, { useEffect, useState } from 'react'
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts'
import { SectionCard, ChartTooltipStyle, PhaseBadge } from '../components/SectionCard'
import { apiFetch } from '../services/api'
import { formatBRL, formatNumber } from '../utils/format'

interface ForecastPoint {
  week: string
  is_future: number
  actual: number | null
  forecast: number | null
  baseline_ma4: number | null
  lower_80: number | null
  upper_80: number | null
}

interface ForecastResponse {
  series: string
  availableCategories: string[]
  salesModel: {
    runId: string | null
    algorithm: string | null
    trainWindow: string | null
    evalWindow: string | null
    metrics: Record<string, unknown>
  }
  demandModel: {
    runId: string | null
    algorithm: string | null
    metrics: {
      avg_lgb_wape_pct?: number
      avg_baseline_wape_pct?: number
      per_category?: Record<string, { lgb_wape: number; ma4_wape: number; winner: string }>
    }
  }
  points: ForecastPoint[]
}

export const ForecastsPage: React.FC<{ refreshKey: number }> = ({ refreshKey }) => {
  const [selectedSeries, setSelectedSeries] = useState<string>('TOTAL_REVENUE')
  const [data, setData] = useState<ForecastResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    apiFetch<ForecastResponse>(`/api/forecasts?series=${encodeURIComponent(selectedSeries)}`)
      .then((res) => {
        if (active) {
          setData(res)
          setError(null)
        }
      })
      .catch((err) => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [selectedSeries, refreshKey])

  const isRevenue = selectedSeries === 'TOTAL_REVENUE'
  const chartData = (data?.points ?? []).slice(-38).map((p) => ({
    week: p.week.slice(5),
    fullWeek: p.week,
    actual: p.actual,
    forecast: p.forecast,
    baseline: p.baseline_ma4,
    band: p.lower_80 != null && p.upper_80 != null ? [p.lower_80, p.upper_80] : null,
    isFuture: p.is_future === 1,
  }))

  const firstFutureWeek = chartData.find((d) => d.isFuture)?.week
  const sm = data?.salesModel.metrics ?? {}
  const catName = selectedSeries.replace('CAT::', '')
  const catInfo = !isRevenue ? data?.demandModel.metrics.per_category?.[catName] : undefined

  return (
    <div className="space-y-5">
      {/* KPI strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SectionCard title="Sales Forecast Winner" subtitle={data?.salesModel.evalWindow ?? 'Holdout'}>
          <div className="text-[20px] font-semibold text-white">
            {data?.salesModel.algorithm ?? '—'}
          </div>
          <div className="mt-1 text-[12px] text-[#9aa1b8]">
            WAPE:{' '}
            <strong className="text-emerald-300">
              {String(sm.best_wape_pct ?? '—')}%
            </strong>{' '}
            vs 4-wk MA baseline{' '}
            <strong className="text-amber-300">{String(sm.baseline_wape_pct ?? '—')}%</strong>
          </div>
        </SectionCard>

        <SectionCard title="Model Comparison (Sales)" subtitle="Time-split Jun–Aug 2018">
          <div className="space-y-1.5 text-[12.5px]">
            <div className="flex justify-between">
              <span className="text-[#9aa1b8]">ETS Holt-Winters</span>
              <span className="tabular-nums font-medium text-white">{String(sm.ets_wape_pct ?? '—')}% WAPE</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9aa1b8]">LightGBM (lags)</span>
              <span className="tabular-nums font-medium text-white">{String(sm.lightgbm_wape_pct ?? '—')}% WAPE</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9aa1b8]">4-Wk Moving Avg</span>
              <span className="tabular-nums font-medium text-amber-300">{String(sm.baseline_wape_pct ?? '—')}% WAPE</span>
            </div>
          </div>
        </SectionCard>

        <SectionCard title="Top-15 Category Demand" subtitle="Weekly units (zero-filled)">
          <div className="text-[20px] font-semibold text-sky-300">
            {data?.demandModel.metrics.avg_lgb_wape_pct ?? '—'}%{' '}
            <span className="text-[13px] font-normal text-[#7c849e]">avg LightGBM WAPE</span>
          </div>
          <div className="mt-1 text-[12px] text-[#9aa1b8]">
            Baseline 4-wk MA avg:{' '}
            <strong className="text-amber-300">
              {data?.demandModel.metrics.avg_baseline_wape_pct ?? '—'}%
            </strong>
          </div>
        </SectionCard>
      </div>

      {/* Main Forecast Chart */}
      <SectionCard
        title={isRevenue ? 'Weekly Sales Forecast (Next 8 Weeks)' : `Weekly Demand Forecast — ${catName}`}
        subtitle={
          isRevenue
            ? 'Actual delivered revenue, holdout validation, 8-week projection & 80% interval'
            : catInfo
              ? `Winner: ${catInfo.winner} · LightGBM ${catInfo.lgb_wape}% WAPE vs 4-wk MA ${catInfo.ma4_wape}%`
              : 'Weekly units ordered (missing weeks filled with 0)'
        }
        right={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Forecast series"
              value={selectedSeries}
              onChange={(e) => setSelectedSeries(e.target.value)}
              className="rounded-lg border border-white/[0.1] bg-[#0b0c13] px-3 py-1.5 text-[12px] text-white outline-none"
            >
              <option value="TOTAL_REVENUE">Total Weekly Revenue (R$)</option>
              {(data?.availableCategories ?? []).map((cat) => (
                <option key={cat} value={`CAT::${cat}`}>
                  Category: {cat} (units)
                </option>
              ))}
            </select>
            <PhaseBadge label={`Run ${data?.salesModel.runId?.slice(-6) ?? 'live'}`} tone="live" />
          </div>
        }
      >
        {error ? (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-[12px] text-rose-200">
            {error}
          </div>
        ) : loading ? (
          <div className="flex h-[320px] items-center justify-center text-[13px] text-[#7c849e]">
            Loading forecast series from ML database...
          </div>
        ) : (
          <div className="h-[340px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="week" tick={{ fill: '#7c849e', fontSize: 10.5 }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => (isRevenue ? formatBRL(v, true) : formatNumber(v))}
                  tick={{ fill: '#7c849e', fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip
                  contentStyle={ChartTooltipStyle}
                  formatter={(value: unknown, name: string) => {
                    if (Array.isArray(value)) {
                      const fmt = isRevenue ? formatBRL : formatNumber
                      return [`${fmt(value[0])} – ${fmt(value[1])}`, '80% Range']
                    }
                    const num = Number(value)
                    return [isRevenue ? formatBRL(num) : `${formatNumber(num)} units`, name]
                  }}
                />
                {firstFutureWeek && (
                  <ReferenceLine
                    x={firstFutureWeek}
                    stroke="#8b5cf6"
                    strokeDasharray="3 3"
                    label={{ value: 'Forecast →', position: 'top', fill: '#a78bfa', fontSize: 10 }}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="band"
                  name="80% Interval"
                  fill="rgba(139, 92, 246, 0.18)"
                  stroke="none"
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="actual"
                  name="Actual"
                  stroke="#38bdf8"
                  strokeWidth={2.2}
                  dot={false}
                  connectNulls={false}
                />
                <Line
                  type="monotone"
                  dataKey="forecast"
                  name="Forecast"
                  stroke="#a78bfa"
                  strokeWidth={2.4}
                  strokeDasharray="5 3"
                  dot={{ r: 2.5, fill: '#a78bfa' }}
                  connectNulls={false}
                />
                <Line
                  type="monotone"
                  dataKey="baseline"
                  name="4-Wk MA Baseline"
                  stroke="#2dd4bf"
                  strokeWidth={1.4}
                  strokeDasharray="2 4"
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </SectionCard>

      {/* Demand WAPE Breakdown Table */}
      {data?.demandModel.metrics.per_category && (
        <SectionCard
          title="Per-Category Holdout Accuracy (Jun–Aug 2018)"
          subtitle="Honest WAPE comparison vs. 4-week moving average baseline"
        >
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(data.demandModel.metrics.per_category).map(([cat, m]) => {
              const beats = m.lgb_wape <= m.ma4_wape
              return (
                <button
                  key={cat}
                  onClick={() => setSelectedSeries(`CAT::${cat}`)}
                  className={`rounded-lg border p-3 text-left transition ${
                    selectedSeries === `CAT::${cat}`
                      ? 'border-violet-500/50 bg-violet-500/10'
                      : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[12px] font-medium text-white">{cat}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        beats ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {m.winner}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-3 text-[11px] text-[#9aa1b8] tabular-nums">
                    <span>LGB: <strong className="text-white">{m.lgb_wape}%</strong></span>
                    <span>MA4: <strong className="text-[#c7cde0]">{m.ma4_wape}%</strong></span>
                  </div>
                </button>
              )
            })}
          </div>
        </SectionCard>
      )}
    </div>
  )
}
