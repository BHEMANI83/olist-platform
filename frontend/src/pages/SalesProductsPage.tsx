import React, { useState } from 'react'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts'
import { Download, CreditCard, Star, Package, AlertTriangle } from 'lucide-react'
import { SectionCard, ChartTooltipStyle } from '../components/SectionCard'
import { overview, type FilteredMetrics } from '../services/dataService'
import { exportToCsv, formatBRL, formatNumber } from '../utils/format'

interface SalesProductsPageProps {
  metrics: FilteredMetrics
}

export const SalesProductsPage: React.FC<SalesProductsPageProps> = ({ metrics }) => {
  const [prodTab, setProdTab] = useState<'top' | 'bottom'>('top')
  const [catTab, setCatTab] = useState<'top' | 'bottom'>('top')

  const productRows = prodTab === 'top' ? overview.topProducts.slice(0, 10) : overview.bottomProducts.slice(0, 10)
  const categoryRows = catTab === 'top' ? overview.topCategories.slice(0, 10) : overview.bottomCategories.slice(0, 10)

  const payTotal = overview.payments.reduce((s, p) => s + p.value, 0)
  const freightShare =
    metrics.revenue + metrics.freight > 0
      ? (metrics.freight / (metrics.revenue + metrics.freight)) * 100
      : 0

  return (
    <div className="space-y-5">
      {/* Top metrics strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SectionCard title="Item Revenue (excl. Freight)" subtitle="Primary KPI per specification B5">
          <div className="tabular-nums text-[26px] font-semibold text-white">
            {formatBRL(metrics.revenue)}
          </div>
          <div className="mt-1 text-[12px] text-[#7c849e]">
            {formatNumber(metrics.units)} units across {formatNumber(metrics.orders)} delivered orders
          </div>
        </SectionCard>

        <SectionCard title="Freight Charges" subtitle="Tracked separately from item revenue">
          <div className="tabular-nums text-[26px] font-semibold text-sky-300">
            {formatBRL(metrics.freight)}
          </div>
          <div className="mt-1 text-[12px] text-[#7c849e]">
            {freightShare.toFixed(1)}% of gross item + freight total
          </div>
        </SectionCard>

        <SectionCard title="Avg. Review Rating" subtitle="Across delivered orders in selection">
          <div className="flex items-center gap-2">
            <span className="tabular-nums text-[26px] font-semibold text-amber-300">
              {metrics.avgReview.toFixed(2)}
            </span>
            <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
            <span className="text-[12px] text-[#7c849e]">/ 5.0</span>
          </div>
          <div className="mt-1 text-[12px] text-[#7c849e]">
            On-time delivery: <strong className="text-emerald-300">{metrics.onTimeRate.toFixed(1)}%</strong>
          </div>
        </SectionCard>
      </div>

      {/* Category chart + Payments */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="Category Revenue Ranking"
          subtitle="Modeling window totals (all-states reference)"
          className="xl:col-span-8"
          right={
            <div className="flex rounded-lg border border-white/[0.08] bg-[#0b0c13] p-0.5 text-[11px]">
              {(['top', 'bottom'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setCatTab(t)}
                  className={`rounded-md px-2.5 py-1 font-medium capitalize transition ${
                    catTab === t ? 'bg-violet-600/30 text-violet-200' : 'text-[#7c849e] hover:text-white'
                  }`}
                >
                  {t} 10
                </button>
              ))}
            </div>
          }
        >
          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={categoryRows}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
              >
                <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v) => formatBRL(v, true)}
                  tick={{ fill: '#7c849e', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="category"
                  tick={{ fill: '#c7cde0', fontSize: 11 }}
                  width={150}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={ChartTooltipStyle}
                  formatter={(v: number) => [formatBRL(v), 'Revenue']}
                />
                <Bar
                  dataKey="revenue"
                  fill={catTab === 'top' ? '#8b5cf6' : '#f59e0b'}
                  radius={[0, 5, 5, 0]}
                  maxBarSize={20}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="Payment Methods"
          subtitle="Aggregated separately from order_items (B10.3)"
          className="xl:col-span-4"
        >
          <div className="space-y-3.5 pt-1">
            {overview.payments.map((p) => {
              const share = payTotal > 0 ? (p.value / payTotal) * 100 : 0
              return (
                <div key={p.type} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-3.5 w-3.5 text-teal-400" />
                      <span className="font-medium capitalize text-white">
                        {p.type.replace('_', ' ')}
                      </span>
                    </div>
                    <span className="tabular-nums text-[#eef0f8]">
                      {formatBRL(p.value, true)}{' '}
                      <span className="text-[11px] text-[#6f7792]">({share.toFixed(1)}%)</span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.05]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-teal-500 to-sky-400"
                      style={{ width: `${Math.max(share, 1)}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-[#6f7792]">
                    {formatNumber(p.count)} entries · avg {p.avgInstallments} installments
                  </div>
                </div>
              )
            })}
          </div>
        </SectionCard>
      </div>

      {/* Product Table */}
      <SectionCard
        title={prodTab === 'top' ? 'Top 10 Products by Revenue' : 'Bottom 10 Products (3+ units sold)'}
        subtitle="Ranked by delivered item revenue; cost data is unavailable in Olist (see B1)"
        right={
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-white/[0.08] bg-[#0b0c13] p-0.5 text-[11px]">
              {(['top', 'bottom'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setProdTab(t)}
                  className={`rounded-md px-2.5 py-1 font-medium capitalize transition ${
                    prodTab === t ? 'bg-violet-600/30 text-violet-200' : 'text-[#7c849e] hover:text-white'
                  }`}
                >
                  {t} 10
                </button>
              ))}
            </div>
            <button
              onClick={() =>
                exportToCsv(`olist_${prodTab}_products.csv`, productRows as unknown as Array<Record<string, unknown>>)
              }
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-[#c7cde0] hover:bg-white/[0.08]"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-[11px] font-semibold text-[#6f7792] uppercase">
                <th className="py-2.5 pr-4">#</th>
                <th className="py-2.5 pr-4">Product ID</th>
                <th className="py-2.5 pr-4">Category</th>
                <th className="py-2.5 pr-4 text-right">Revenue</th>
                <th className="py-2.5 pr-4 text-right">Units</th>
                <th className="py-2.5 pr-4 text-right">Avg Price</th>
                <th className="py-2.5 text-right">Avg Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {productRows.map((p, idx) => (
                <tr key={p.productId} className="transition hover:bg-white/[0.025]">
                  <td className="py-2.5 pr-4 text-[#6f7792]">{idx + 1}</td>
                  <td className="py-2.5 pr-4 font-mono text-[12px] text-violet-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Package className="h-3.5 w-3.5 text-[#5e6680]" />
                      {p.shortId}…
                    </span>
                  </td>
                  <td className="py-2.5 pr-4 text-[#eef0f8]">{p.category}</td>
                  <td className="tabular-nums py-2.5 pr-4 text-right font-semibold text-white">
                    {formatBRL(p.revenue)}
                  </td>
                  <td className="tabular-nums py-2.5 pr-4 text-right text-[#c7cde0]">
                    {formatNumber(p.units)}
                  </td>
                  <td className="tabular-nums py-2.5 pr-4 text-right text-[#c7cde0]">
                    {formatBRL(p.avgPrice)}
                  </td>
                  <td className="tabular-nums py-2.5 text-right">
                    {p.avgReview != null ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          p.avgReview >= 4
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : p.avgReview >= 3
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        ★ {p.avgReview.toFixed(2)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {/* Regional Performance & Late Delivery Table */}
      <SectionCard
        title="Regional Performance & Late Delivery Rate"
        subtitle="Filtered by current date range and category"
        right={
          <button
            onClick={() =>
              exportToCsv('olist_state_performance.csv', metrics.stateBreakdown as unknown as Array<Record<string, unknown>>)
            }
            className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-[#c7cde0] hover:bg-white/[0.08]"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
        }
      >
        <div className="max-h-[340px] overflow-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="sticky top-0 bg-[#12141e]">
              <tr className="border-b border-white/[0.06] text-[11px] font-semibold text-[#6f7792] uppercase">
                <th className="py-2.5 pr-4">State</th>
                <th className="py-2.5 pr-4 text-right">Revenue</th>
                <th className="py-2.5 pr-4 text-right">Orders</th>
                <th className="py-2.5 pr-4 text-right">Freight</th>
                <th className="py-2.5 pr-4 text-right">Avg Days</th>
                <th className="py-2.5 pr-4 text-right">Late Rate</th>
                <th className="py-2.5 text-right">Avg Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {metrics.stateBreakdown.map((s) => (
                <tr key={s.state} className="transition hover:bg-white/[0.025]">
                  <td className="py-2 pr-4 font-semibold text-white">{s.state}</td>
                  <td className="tabular-nums py-2 pr-4 text-right text-white">
                    {formatBRL(s.revenue)}
                  </td>
                  <td className="tabular-nums py-2 pr-4 text-right text-[#c7cde0]">
                    {formatNumber(s.orders)}
                  </td>
                  <td className="tabular-nums py-2 pr-4 text-right text-[#9aa1b8]">
                    {formatBRL(s.freight)}
                  </td>
                  <td className="tabular-nums py-2 pr-4 text-right text-[#c7cde0]">
                    {s.avgDeliveryDays.toFixed(1)}d
                  </td>
                  <td className="tabular-nums py-2 pr-4 text-right">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                        s.lateRate >= 15
                          ? 'bg-rose-500/15 text-rose-300'
                          : s.lateRate >= 9
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {s.lateRate >= 15 && <AlertTriangle className="h-3 w-3" />}
                      {s.lateRate.toFixed(1)}%
                    </span>
                  </td>
                  <td className="tabular-nums py-2 text-right text-[#c7cde0]">
                    {s.avgReview.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  )
}
