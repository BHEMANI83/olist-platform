import React, { useEffect, useState } from 'react'
import { Sparkles, ArrowRight, Package, ShoppingBag } from 'lucide-react'
import { SectionCard, PhaseBadge } from '../components/SectionCard'
import { apiFetch } from '../services/api'
import { formatBRL, formatNumber } from '../utils/format'

interface RecsResponse {
  model: {
    runId: string | null
    algorithm: string | null
    metrics: {
      cat_hit_rate_at_10_pct?: number
      baseline_pop_hit_rate_pct?: number
      evaluated_repeat_customers?: number
      copurchase_pairs?: number
    }
  }
  coPurchasePairs: Array<{ categoryA: string; categoryB: string; coOrders: number }>
  customers: string[]
  selectedCustomer: string | null
  boughtCategories: string[]
  recommendations: Array<{
    rank: number
    product_id: string
    category: string
    price: number
    orders: number
    score: number
    reason: string
  }>
}

export const RecommendationsPage: React.FC<{ refreshKey: number }> = ({ refreshKey }) => {
  const [data, setData] = useState<RecsResponse | null>(null)
  const [selectedCid, setSelectedCid] = useState<string>('')

  useEffect(() => {
    const q = selectedCid ? `?customer_id=${encodeURIComponent(selectedCid)}` : ''
    apiFetch<RecsResponse>(`/api/recommendations${q}`)
      .then((res) => {
        setData(res)
        if (!selectedCid && res.selectedCustomer) {
          setSelectedCid(res.selectedCustomer)
        }
      })
      .catch(() => {})
  }, [selectedCid, refreshKey])

  const maxCo = Math.max(...(data?.coPurchasePairs.map((p) => p.coOrders) ?? [1]), 1)

  return (
    <div className="space-y-5">
      {/* KPI strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SectionCard title="Category Hit Rate @ 10" subtitle="Evaluated on holdout repeat orders">
          <div className="tabular-nums text-[26px] font-semibold text-emerald-300">
            {data?.model.metrics.cat_hit_rate_at_10_pct ?? '—'}%
          </div>
          <div className="mt-1 text-[12px] text-[#7c849e]">
            Popularity baseline: <strong className="text-amber-300">{data?.model.metrics.baseline_pop_hit_rate_pct ?? '—'}%</strong>
          </div>
        </SectionCard>

        <SectionCard title="Co-Purchase Pairs Found" subtitle="Distinct multi-category order pairs">
          <div className="tabular-nums text-[26px] font-semibold text-violet-300">
            {formatNumber(data?.model.metrics.copurchase_pairs ?? 0)}
          </div>
          <div className="mt-1 text-[12px] text-[#7c849e]">
            Evaluated across {formatNumber(data?.model.metrics.evaluated_repeat_customers ?? 0)} repeat customers
          </div>
        </SectionCard>

        <SectionCard title="Recommendation Policy" subtitle="FR-10 compliance">
          <div className="text-[14px] font-semibold text-white">Top 10 Unseen Products</div>
          <div className="mt-1 text-[12px] text-[#7c849e]">
            Excludes already-purchased items; falls back to category popularity when sparse.
          </div>
        </SectionCard>
      </div>

      {/* Main split */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Top Co-Purchase Pairs */}
        <SectionCard
          title="Frequently Bought Together Categories"
          subtitle="Derived from real multi-category delivered baskets"
          className="xl:col-span-5"
          right={<PhaseBadge label={data?.model.algorithm?.split(' ')[0] ?? 'Co-purchase'} tone="live" />}
        >
          <div className="space-y-3">
            {(data?.coPurchasePairs ?? []).slice(0, 10).map((p, i) => (
              <div key={i} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <div className="flex min-w-0 items-center gap-1.5 text-[#eef0f8]">
                    <span className="truncate font-medium">{p.categoryA}</span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-violet-400" />
                    <span className="truncate font-medium">{p.categoryB}</span>
                  </div>
                  <span className="tabular-nums shrink-0 text-[11.5px] font-semibold text-teal-300">
                    {p.coOrders} orders
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.05]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-teal-400"
                    style={{ width: `${(p.coOrders / maxCo) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>

        {/* Customer Lookup & Top-10 Recs */}
        <SectionCard
          title="Personalized Customer Recommendations"
          subtitle="Select a repeat customer to inspect their top 10 recommended products"
          className="xl:col-span-7"
          right={
            <select
              aria-label="Select customer"
              value={selectedCid}
              onChange={(e) => setSelectedCid(e.target.value)}
              className="rounded-lg border border-white/[0.1] bg-[#0b0c13] px-3 py-1.5 font-mono text-[11.5px] text-violet-200 outline-none"
            >
              {(data?.customers ?? []).map((cid) => (
                <option key={cid} value={cid} className="bg-[#12141e]">
                  {cid.slice(0, 14)}…
                </option>
              ))}
            </select>
          }
        >
          <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#7c849e]">
              <ShoppingBag className="h-3.5 w-3.5 text-sky-400" /> Previously bought:
            </span>
            {(data?.boughtCategories ?? []).map((c) => (
              <span
                key={c}
                className="rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-0.5 text-[11px] text-sky-200"
              >
                {c}
              </span>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[10.5px] font-semibold text-[#6f7792] uppercase">
                  <th className="py-2 pr-3">Rank</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3 text-right">Price</th>
                  <th className="py-2 pr-3 text-right">Score</th>
                  <th className="py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {(data?.recommendations ?? []).map((r) => (
                  <tr key={r.product_id} className="hover:bg-white/[0.025]">
                    <td className="py-2.5 pr-3">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-violet-500/20 text-[10.5px] font-semibold text-violet-200">
                        {r.rank}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11.5px] text-violet-300">
                      <span className="inline-flex items-center gap-1">
                        <Package className="h-3 w-3 text-[#5e6680]" />
                        {r.product_id.slice(0, 8)}…
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-white">{r.category}</td>
                    <td className="tabular-nums py-2.5 pr-3 text-right text-[#c7cde0]">
                      {formatBRL(r.price)}
                    </td>
                    <td className="tabular-nums py-2.5 pr-3 text-right text-emerald-300">
                      {(r.score * 100).toFixed(0)}%
                    </td>
                    <td className="py-2.5 text-[11px] text-[#9aa1b8]">
                      <span className="inline-flex items-center gap-1">
                        <Sparkles className="h-3 w-3 text-violet-400" />
                        {r.reason}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>
    </div>
  )
}
