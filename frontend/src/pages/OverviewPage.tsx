import React, { useMemo, useState } from 'react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
} from 'recharts'
import {
  DollarSign,
  ShoppingCart,
  Users,
  Receipt,
  Truck,
  Sparkles,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react'
import { KpiCard } from '../components/KpiCard'
import { SectionCard, ChartTooltipStyle, PhaseBadge } from '../components/SectionCard'
import { meta, overview, trends, type FilteredMetrics } from '../services/dataService'
import { formatBRL, formatMonthShort, formatNumber, formatPercent } from '../utils/format'
import type { PageId } from '../types/data'

const DONUT_COLORS = ['#8b5cf6', '#2dd4bf', '#38bdf8', '#f59e0b', '#f43f5e', '#6366f1']

interface OverviewPageProps {
  metrics: FilteredMetrics
  onNavigate: (page: PageId) => void
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ metrics, onNavigate }) => {
  const [granularity, setGranularity] = useState<'monthly' | 'weekly'>('monthly')

  const revSpark = useMemo(() => metrics.monthlySeries.map((d) => d.revenue), [metrics.monthlySeries])
  const ordSpark = useMemo(() => metrics.monthlySeries.map((d) => d.orders), [metrics.monthlySeries])
  const aovSpark = useMemo(
    () => metrics.monthlySeries.map((d) => (d.orders > 0 ? d.revenue / d.orders : 0)),
    [metrics.monthlySeries],
  )
  const lateSpark = useMemo(
    () => metrics.monthlySeries.map((d) => Math.max(0, 100 - d.lateRate)),
    [metrics.monthlySeries],
  )

  const trendData = useMemo(() => {
    if (granularity === 'weekly') {
      return trends.weekly.slice(-28).map((w) => ({
        label: w.w.slice(5),
        revenue: w.r,
        orders: w.o,
        baseline: w.ma4,
      }))
    }
    return metrics.monthlySeries.map((m) => ({
      label: formatMonthShort(m.month),
      revenue: m.revenue,
      orders: m.orders,
      lateRate: m.lateRate,
    }))
  }, [granularity, metrics.monthlySeries])

  // Donut top 5 + Other
  const donutData = useMemo(() => {
    const top5 = metrics.categoryBreakdown.slice(0, 5)
    const rest = metrics.categoryBreakdown.slice(5)
    const restRev = rest.reduce((s, r) => s + r.revenue, 0)
    const total = top5.reduce((s, r) => s + r.revenue, 0) + restRev
    const items = top5.map((c) => ({
      name: c.name,
      value: Math.round(c.revenue),
      share: total > 0 ? (c.revenue / total) * 100 : 0,
    }))
    if (restRev > 0) {
      items.push({
        name: 'Other Categories',
        value: Math.round(restRev),
        share: total > 0 ? (restRev / total) * 100 : 0,
      })
    }
    return items
  }, [metrics.categoryBreakdown])

  const donutTotal = donutData.reduce((s, d) => s + d.value, 0)

  // Funnel stages from real raw order statuses
  const statusMap = new Map(overview.orderStatus.map((s) => [s.status, s.count]))
  const totalOrdersAll = overview.orderStatus.reduce((s, x) => s + x.count, 0)
  const funnelStages = [
    { label: 'All Placed Orders', count: totalOrdersAll, color: '#6366f1' },
    { label: 'Approved / Processed', count: totalOrdersAll - (statusMap.get('created') ?? 0), color: '#8b5cf6' },
    { label: 'Shipped + Delivered', count: (statusMap.get('shipped') ?? 0) + (statusMap.get('delivered') ?? 0), color: '#38bdf8' },
    { label: 'Delivered', count: statusMap.get('delivered') ?? 0, color: '#2dd4bf' },
    {
      label: 'Canceled / Unavail.',
      count: (statusMap.get('canceled') ?? 0) + (statusMap.get('unavailable') ?? 0),
      color: '#f43f5e',
    },
  ]

  const topRegions = metrics.stateBreakdown.slice(0, 6)
  const maxStateRev = Math.max(...topRegions.map((s) => s.revenue), 1)
  const worstState = [...metrics.stateBreakdown]
    .filter((s) => s.orders >= 500)
    .sort((a, b) => b.lateRate - a.lateRate)[0]

  const peakMonth = [...metrics.monthlySeries].sort((a, b) => b.revenue - a.revenue)[0]

  // Last 12 weeks actual + 4-week MA baseline preview
  const forecastPreview = trends.weekly.slice(-16).map((w) => ({
    week: w.w.slice(5),
    actual: w.r,
    ma4: w.ma4,
  }))

  return (
    <div className="space-y-5">
      {/* Row 1: 5 Executive KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard
          label="Total Revenue"
          value={formatBRL(metrics.revenue, true)}
          deltaPct={metrics.revenueDeltaPct}
          deltaLabel="2nd half vs 1st"
          icon={<DollarSign className="h-3.5 w-3.5" />}
          accent="#8b5cf6"
          sparkData={revSpark}
        />
        <KpiCard
          label="Delivered Orders"
          value={formatNumber(metrics.orders)}
          deltaPct={metrics.ordersDeltaPct}
          deltaLabel={`${formatNumber(metrics.units)} units`}
          icon={<ShoppingCart className="h-3.5 w-3.5" />}
          accent="#38bdf8"
          sparkData={ordSpark}
        />
        <KpiCard
          label="Avg. Order Value"
          value={formatBRL(metrics.aov)}
          sublabel="Item price excl. freight"
          icon={<Receipt className="h-3.5 w-3.5" />}
          accent="#2dd4bf"
          sparkData={aovSpark}
        />
        <KpiCard
          label="Unique Customers"
          value={formatNumber(meta.summary.customers)}
          sublabel={`${formatPercent(meta.summary.repeatRate, 1)} repeat rate`}
          icon={<Users className="h-3.5 w-3.5" />}
          accent="#f59e0b"
          badge="Window"
        />
        <KpiCard
          label="On-Time Delivery"
          value={formatPercent(metrics.onTimeRate, 1)}
          sublabel={`Avg ${metrics.avgDeliveryDays.toFixed(1)} days`}
          icon={<Truck className="h-3.5 w-3.5" />}
          accent={metrics.onTimeRate >= 90 ? '#10b981' : '#f43f5e'}
          sparkData={lateSpark}
        />
      </div>

      {/* Row 2: Revenue Over Time + Revenue by Category Donut */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="Revenue Over Time"
          subtitle={
            granularity === 'monthly'
              ? 'Delivered item revenue matching current filters'
              : 'Global last 28 weeks actual revenue with 4-week MA baseline'
          }
          className="xl:col-span-8"
          right={
            <div className="flex rounded-lg border border-white/[0.08] bg-[#0b0c13] p-0.5 text-[11px]">
              {(['monthly', 'weekly'] as const).map((g) => (
                <button
                  key={g}
                  onClick={() => setGranularity(g)}
                  className={`rounded-md px-2.5 py-1 font-medium capitalize transition ${
                    granularity === g ? 'bg-violet-600/30 text-violet-200' : 'text-[#7c849e] hover:text-white'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          }
        >
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="revAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.38} />
                    <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#7c849e', fontSize: 11 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatBRL(v, true)}
                  tick={{ fill: '#7c849e', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip
                  contentStyle={ChartTooltipStyle}
                  formatter={(value: number, name: string) => [
                    formatBRL(value),
                    name === 'revenue' ? 'Revenue' : '4-Wk Avg Baseline',
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#8b5cf6"
                  strokeWidth={2.2}
                  fill="url(#revAreaGrad)"
                  dot={false}
                  activeDot={{ r: 4, fill: '#a78bfa' }}
                />
                {granularity === 'weekly' && (
                  <Area
                    type="monotone"
                    dataKey="baseline"
                    stroke="#2dd4bf"
                    strokeWidth={1.6}
                    strokeDasharray="4 4"
                    fill="none"
                    dot={false}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="Revenue by Category"
          subtitle="Top 5 categories + remaining share"
          className="xl:col-span-4"
          right={
            <button
              onClick={() => onNavigate('sales')}
              className="flex items-center gap-1 text-[11px] font-medium text-violet-300 hover:text-violet-200"
            >
              Details <ArrowRight className="h-3 w-3" />
            </button>
          }
        >
          <div className="flex h-[260px] flex-col items-center justify-between gap-3 sm:flex-row">
            <div className="relative h-[185px] w-[185px] shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={donutData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={56}
                    outerRadius={82}
                    paddingAngle={2.5}
                    stroke="none"
                  >
                    {donutData.map((_, i) => (
                      <Cell key={i} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={ChartTooltipStyle}
                    formatter={(v: number) => formatBRL(v)}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <div className="tabular-nums text-[16px] font-semibold text-white">
                  {formatBRL(donutTotal, true)}
                </div>
                <div className="text-[10px] text-[#7c849e]">Total</div>
              </div>
            </div>

            <div className="w-full min-w-0 flex-1 space-y-2">
              {donutData.map((d, i) => (
                <div key={d.name} className="flex items-center justify-between gap-2 text-[11.5px]">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: DONUT_COLORS[i % DONUT_COLORS.length] }}
                    />
                    <span className="truncate text-[#c7cde0]">{d.name}</span>
                  </div>
                  <span className="tabular-nums shrink-0 font-medium text-[#eef0f8]">
                    {d.share.toFixed(1)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Row 3: Order Status Funnel + Order Activity Bar + Top Regions */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="Order Lifecycle Funnel"
          subtitle="All-time raw dataset status distribution"
          className="xl:col-span-4"
        >
          <div className="space-y-3 pt-1">
            {funnelStages.map((stage) => {
              const pct = totalOrdersAll > 0 ? (stage.count / totalOrdersAll) * 100 : 0
              return (
                <div key={stage.label}>
                  <div className="mb-1 flex items-center justify-between text-[12px]">
                    <span className="text-[#c7cde0]">{stage.label}</span>
                    <span className="tabular-nums font-medium text-white">
                      {formatNumber(stage.count)}{' '}
                      <span className="text-[11px] text-[#6f7792]">({pct.toFixed(1)}%)</span>
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.05]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(pct, 1.5)}%`,
                        background: stage.color,
                      }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px] text-[#7c849e]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              {meta.qualityNotes.ordersWithoutItems} canceled/unavailable orders have no item rows.
            </span>
          </div>
        </SectionCard>

        <SectionCard
          title="Order Activity"
          subtitle="Monthly delivered orders & late delivery count"
          className="xl:col-span-4"
        >
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={metrics.monthlySeries.map((m) => ({
                  label: formatMonthShort(m.month),
                  orders: m.orders,
                }))}
                margin={{ top: 8, right: 6, left: -12, bottom: 0 }}
              >
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#7c849e', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fill: '#7c849e', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => formatNumber(v, true)}
                />
                <Tooltip
                  contentStyle={ChartTooltipStyle}
                  formatter={(v: number) => [formatNumber(v), 'Orders']}
                />
                <Bar dataKey="orders" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="Top Regions by Revenue"
          subtitle="Leading Brazilian states with delivery health"
          className="xl:col-span-4"
        >
          <div className="space-y-3 pt-1">
            {topRegions.map((st, idx) => (
              <div key={st.state} className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded bg-white/[0.06] text-[10px] font-semibold text-[#c7cde0]">
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-white">{st.state}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                        st.lateRate > 12
                          ? 'bg-rose-500/15 text-rose-300'
                          : st.lateRate > 8
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {st.lateRate.toFixed(1)}% late
                    </span>
                  </div>
                  <span className="tabular-nums font-medium text-[#eef0f8]">
                    {formatBRL(st.revenue, true)}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.05]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-400"
                    style={{ width: `${(st.revenue / maxStateRev) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      {/* Row 4: Forecast Preview + Executive Insight Card */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="Weekly Sales vs. Baseline"
          subtitle={`Holdout 4-week moving-average WAPE: ${trends.baselineWapePct}% (${trends.holdoutWindow})`}
          className="xl:col-span-8"
          right={<PhaseBadge label="Phase 1 Baseline · ML in Phase 5" tone="baseline" />}
        >
          <div className="h-[190px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={forecastPreview} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="fcGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6366f1" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="#6366f1" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis
                  dataKey="week"
                  tick={{ fill: '#7c849e', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatBRL(v, true)}
                  tick={{ fill: '#7c849e', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={60}
                />
                <Tooltip
                  contentStyle={ChartTooltipStyle}
                  formatter={(v: number, name: string) => [
                    formatBRL(v),
                    name === 'actual' ? 'Actual Weekly Sales' : '4-Wk Avg Baseline',
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="actual"
                  stroke="#8b5cf6"
                  strokeWidth={2}
                  fill="url(#fcGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="ma4"
                  stroke="#2dd4bf"
                  strokeWidth={1.6}
                  strokeDasharray="4 4"
                  fill="none"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="Key Insights"
          subtitle="Computed directly from filtered Olist data"
          className="xl:col-span-4"
          variant="insight"
          right={<Sparkles className="h-4 w-4 text-violet-300" />}
        >
          <div className="space-y-3 text-[12.5px] leading-relaxed text-[#d4d9eb]">
            {peakMonth && (
              <p>
                Peak revenue landed in{' '}
                <strong className="text-white">{formatMonthShort(peakMonth.month)}</strong> at{' '}
                <strong className="text-violet-300">{formatBRL(peakMonth.revenue, true)}</strong>{' '}
                ({formatNumber(peakMonth.orders)} delivered orders).
              </p>
            )}
            <p>
              Only <strong className="text-amber-300">{meta.summary.repeatRate}%</strong> of
              customers placed 2+ orders, so retention modeling should rank repeat likelihood
              rather than binary accuracy.
            </p>
            {worstState && (
              <p>
                Highest late-delivery risk (500+ orders) is{' '}
                <strong className="text-rose-300">{worstState.state}</strong> at{' '}
                <strong className="text-rose-300">{worstState.lateRate}%</strong> late.
              </p>
            )}
            <button
              onClick={() => onNavigate('churn')}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-violet-400/35 bg-violet-500/20 px-3 py-2 text-[12px] font-medium text-white transition hover:bg-violet-500/30"
            >
              Inspect Retention Risk
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </SectionCard>
      </div>
    </div>
  )
}
