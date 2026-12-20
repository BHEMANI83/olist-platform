import React, { useEffect, useState } from 'react'
import { Download, Search, Info } from 'lucide-react'
import { SectionCard, PhaseBadge } from '../components/SectionCard'
import { apiFetch } from '../services/api'
import { exportToCsv, formatBRL, formatDateShort, formatNumber } from '../utils/format'

type RiskTier = 'Minimal' | 'Low' | 'Moderate' | 'Elevated' | 'High'

interface ChurnResponse {
  model: {
    runId: string | null
    version: string | null
    algorithm: string | null
    baselineName: string | null
    metrics: {
      pr_auc?: number
      roc_auc?: number
      top10_lift?: number
      base_repeat_rate_pct?: number
      clv_top10_share_pct?: number
    }
  }
  riskBuckets: Array<{
    tier: RiskTier
    customers: number
    valueAtRisk: number
    clv180d: number
    shareCustomers: number
    shareValue: number
    avgRecency: number
    avgRepeatProbPct: number
  }>
  retentionList: Array<{
    customerId: string
    shortId: string
    segment: string
    riskTier: RiskTier
    state: string
    lastOrder: string
    recencyDays: number
    frequency: number
    monetary: number
    avgReview: number | null
    repeatProbPct: number
    churnRiskPct: number
    expectedClv180d: number
  }>
}

const TIER_META: Record<RiskTier, { color: string; bg: string; border: string; note: string }> = {
  Minimal: { color: '#2dd4bf', bg: 'rgba(45, 212, 191, 0.12)', border: 'rgba(45, 212, 191, 0.35)', note: 'Loyal (2+ orders, ≤180d)' },
  Low: { color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.12)', border: 'rgba(56, 189, 248, 0.35)', note: 'Recent (≤90 days)' },
  Moderate: { color: '#a78bfa', bg: 'rgba(167, 139, 250, 0.12)', border: 'rgba(167, 139, 250, 0.35)', note: 'Occasional (91–180d)' },
  Elevated: { color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)', border: 'rgba(245, 158, 11, 0.35)', note: 'Inactive >180d' },
  High: { color: '#f43f5e', bg: 'rgba(244, 63, 94, 0.12)', border: 'rgba(244, 63, 94, 0.35)', note: 'High-value inactive (top 20%)' },
}

const arcPath = (cx: number, cy: number, r: number, startDeg: number, endDeg: number): string => {
  const rad = (d: number) => ((d - 180) * Math.PI) / 180
  const x1 = cx + r * Math.cos(rad(startDeg))
  const y1 = cy + r * Math.sin(rad(startDeg))
  const x2 = cx + r * Math.cos(rad(endDeg))
  const y2 = cy + r * Math.sin(rad(endDeg))
  const large = endDeg - startDeg > 180 ? 1 : 0
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`
}

export const ChurnRiskPage: React.FC<{ refreshKey: number }> = ({ refreshKey }) => {
  const [selectedTiers, setSelectedTiers] = useState<RiskTier[]>(['Elevated', 'High'])
  const [search, setSearch] = useState('')
  const [data, setData] = useState<ChurnResponse | null>(null)

  useEffect(() => {
    const params = new URLSearchParams()
    if (selectedTiers.length > 0) params.set('tiers', selectedTiers.join(','))
    if (search.trim()) params.set('search', search.trim())
    params.set('limit', '120')
    apiFetch<ChurnResponse>(`/api/churn?${params.toString()}`)
      .then(setData)
      .catch(() => {})
  }, [selectedTiers, search, refreshKey])

  const toggleTier = (tier: RiskTier) => {
    setSelectedTiers((prev) => (prev.includes(tier) ? prev.filter((t) => t !== tier) : [...prev, tier]))
  }

  const buckets = data?.riskBuckets ?? []
  const highElevated = buckets.filter((b) => b.tier === 'Elevated' || b.tier === 'High')
  const totalRiskValue = highElevated.reduce((s, b) => s + b.valueAtRisk, 0)
  const totalRiskCustomers = highElevated.reduce((s, b) => s + b.customers, 0)

  let cursor = 0
  const gaugeArcs = buckets.map((b) => {
    const span = Math.max((b.shareValue / 100) * 180, 3)
    const start = cursor
    const end = Math.min(cursor + span, 180)
    cursor = end
    return { ...b, start, end, color: TIER_META[b.tier].color }
  })

  const m = data?.model.metrics ?? {}

  return (
    <div className="space-y-5">
      <SectionCard
        title="ML Churn Prediction & 180-Day CLV"
        subtitle={`Model: ${data?.model.algorithm ?? '—'} · PR-AUC: ${m.pr_auc ?? '—'} · Top-10% Lift: ${m.top10_lift ?? '—'}x vs base ${m.base_repeat_rate_pct ?? '—'}%`}
        right={<PhaseBadge label={`Live Run ${data?.model.version ?? ''}`} tone="live" />}
      >
        <div className="grid grid-cols-1 items-center gap-5 xl:grid-cols-12">
          <div className="flex flex-col items-center justify-center xl:col-span-4">
            <svg viewBox="0 0 280 155" className="w-full max-w-[275px]">
              <path
                d={arcPath(140, 132, 104, 0, 180)}
                fill="none"
                stroke="rgba(255,255,255,0.06)"
                strokeWidth={22}
                strokeLinecap="round"
              />
              {gaugeArcs.map((arc) => (
                <path
                  key={arc.tier}
                  d={arcPath(140, 132, 104, arc.start + 1.2, Math.max(arc.end - 1.2, arc.start + 1.5))}
                  fill="none"
                  stroke={arc.color}
                  strokeWidth={22}
                  strokeOpacity={selectedTiers.includes(arc.tier) ? 1 : 0.35}
                  className="cursor-pointer transition-opacity hover:opacity-100"
                  onClick={() => toggleTier(arc.tier)}
                />
              ))}
              <text x={140} y={102} textAnchor="middle" fill="#ffffff" fontSize={23} fontWeight={700}>
                {formatBRL(totalRiskValue, true)}
              </text>
              <text x={140} y={121} textAnchor="middle" fill="#9aa1b8" fontSize={11}>
                Elevated + High Risk Value
              </text>
              <text x={140} y={138} textAnchor="middle" fill="#6f7792" fontSize={10}>
                from {formatNumber(totalRiskCustomers)} customers
              </text>
            </svg>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 xl:col-span-8">
            {buckets.map((b) => {
              const meta = TIER_META[b.tier]
              const active = selectedTiers.includes(b.tier)
              return (
                <button
                  key={b.tier}
                  onClick={() => toggleTier(b.tier)}
                  className="rounded-xl p-3.5 text-left transition-all"
                  style={{
                    background: active ? meta.bg : 'rgba(255,255,255,0.025)',
                    border: `1px solid ${active ? meta.border : 'rgba(255,255,255,0.07)'}`,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold" style={{ color: meta.color }}>
                      {b.tier}
                    </span>
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: active ? meta.color : 'rgba(255,255,255,0.18)' }}
                    />
                  </div>
                  <div className="mt-2.5 text-[10px] text-[#7c849e]">Value at risk</div>
                  <div className="tabular-nums text-[15px] font-semibold text-white">
                    {formatBRL(b.valueAtRisk, true)}
                  </div>
                  <div className="mt-1.5 text-[10px] text-[#7c849e]">Customers</div>
                  <div className="tabular-nums text-[12px] font-medium text-[#c7cde0]">
                    {formatNumber(b.customers)} <span className="text-[#6f7792]">({b.shareCustomers}%)</span>
                  </div>
                  <div className="mt-1 text-[10px] text-teal-300 tabular-nums">
                    180d CLV: {formatBRL(b.clv180d, true)}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-[11.5px] text-[#9aa1b8]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span>
            Strictly time-split ranking model (train snapshot 2017-09-01, test 2018-03-01, 180-day target; zero future leakage).
            180-day CLV = <code>repeat_prob × avg_order_value</code> (top 10% captures <strong>{m.clv_top10_share_pct ?? '—'}%</strong> of total CLV).
          </span>
        </div>
      </SectionCard>

      <SectionCard
        title="ML-Scored Retention Priority List"
        subtitle={`Showing ${data?.retentionList.length ?? 0} highest-risk records matching filters`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#666e88]" />
              <input
                type="text"
                placeholder="Search ID, state, segment..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-48 rounded-lg border border-white/[0.08] bg-[#0b0c13] py-1.5 pr-3 pl-8 text-[12px] text-[#eef0f8] placeholder-[#5e6680] outline-none focus:border-violet-500/60"
              />
            </div>
            <button
              onClick={() =>
                exportToCsv(
                  'olist_ml_retention_list.csv',
                  (data?.retentionList ?? []) as unknown as Array<Record<string, unknown>>,
                )
              }
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#c7cde0] hover:bg-white/[0.08]"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {(['Minimal', 'Low', 'Moderate', 'Elevated', 'High'] as RiskTier[]).map((tier) => {
            const active = selectedTiers.includes(tier)
            const meta = TIER_META[tier]
            return (
              <button
                key={tier}
                onClick={() => toggleTier(tier)}
                className="rounded-full px-2.5 py-0.5 text-[11px] font-medium transition"
                style={{
                  background: active ? meta.bg : 'rgba(255,255,255,0.04)',
                  color: active ? meta.color : '#7c849e',
                  border: `1px solid ${active ? meta.border : 'rgba(255,255,255,0.08)'}`,
                }}
              >
                {tier}
              </button>
            )
          })}
        </div>

        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="sticky top-0 bg-[#12141e]">
              <tr className="border-b border-white/[0.06] text-[10.5px] font-semibold text-[#6f7792] uppercase">
                <th className="py-2.5 pr-3">Customer ID</th>
                <th className="py-2.5 pr-3">Risk Tier</th>
                <th className="py-2.5 pr-3">Segment</th>
                <th className="py-2.5 pr-3 text-right">Repeat Prob</th>
                <th className="py-2.5 pr-3 text-right">180d CLV</th>
                <th className="py-2.5 pr-3 text-right">Recency</th>
                <th className="py-2.5 pr-3 text-right">Orders</th>
                <th className="py-2.5 pr-3 text-right">Total Value</th>
                <th className="py-2.5">Last Order</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {(data?.retentionList ?? []).map((row) => {
                const meta = TIER_META[row.riskTier]
                return (
                  <tr key={row.customerId} className="transition hover:bg-white/[0.025]">
                    <td className="py-2.5 pr-3 font-mono text-[11.5px] text-violet-300">{row.shortId}…</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                        style={{ background: meta.bg, color: meta.color, border: `1px solid ${meta.border}` }}
                      >
                        {row.riskTier}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-[#eef0f8]">{row.segment}</td>
                    <td className="tabular-nums py-2.5 pr-3 text-right text-sky-300">
                      {row.repeatProbPct.toFixed(1)}%
                    </td>
                    <td className="tabular-nums py-2.5 pr-3 text-right text-emerald-300">
                      {formatBRL(row.expectedClv180d)}
                    </td>
                    <td className="tabular-nums py-2.5 pr-3 text-right text-[#c7cde0]">{row.recencyDays}d</td>
                    <td className="tabular-nums py-2.5 pr-3 text-right text-[#c7cde0]">{row.frequency}</td>
                    <td className="tabular-nums py-2.5 pr-3 text-right font-semibold text-white">
                      {formatBRL(row.monetary)}
                    </td>
                    <td className="tabular-nums py-2.5 text-[#9aa1b8]">{formatDateShort(row.lastOrder)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  )
}
