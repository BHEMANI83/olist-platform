import React from 'react'
import {
  ResponsiveContainer,
  Treemap,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Cell,
} from 'recharts'
import { Download } from 'lucide-react'
import { SectionCard, ChartTooltipStyle, PhaseBadge } from '../components/SectionCard'
import { customers } from '../services/dataService'
import { exportToCsv, formatBRL, formatNumber } from '../utils/format'

const SEGMENT_COLORS: Record<string, string> = {
  Loyal: '#2dd4bf',
  New: '#38bdf8',
  Occasional: '#8b5cf6',
  'High-value inactive': '#f59e0b',
  Inactive: '#f43f5e',
}

interface TreemapContentProps {
  x?: number
  y?: number
  width?: number
  height?: number
  name?: string
  value?: number
  index?: number
  colors: string[]
}

const CustomTreemapCell: React.FC<TreemapContentProps> = ({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  name,
  value,
  index = 0,
  colors,
}) => {
  const fill = colors[index % colors.length]
  const showLabel = width > 78 && height > 44
  return (
    <g>
      <rect
        x={x + 2}
        y={y + 2}
        width={Math.max(width - 4, 0)}
        height={Math.max(height - 4, 0)}
        rx={8}
        fill={fill}
        fillOpacity={0.82}
        stroke="#0b0c13"
        strokeWidth={2}
      />
      {showLabel && (
        <>
          <text
            x={x + 12}
            y={y + 24}
            fill="#ffffff"
            fontSize={12}
            fontWeight={600}
            style={{ pointerEvents: 'none' }}
          >
            {name}
          </text>
          <text
            x={x + 12}
            y={y + 42}
            fill="rgba(255,255,255,0.85)"
            fontSize={11}
            style={{ pointerEvents: 'none' }}
          >
            {value != null ? `${formatNumber(value)} customers` : ''}
          </text>
        </>
      )}
    </g>
  )
}

export const CustomersRfmPage: React.FC<{ summaryOnly?: boolean }> = ({ summaryOnly = false }) => {
  const treemapData = customers.segments.map((s) => ({
    name: s.segment,
    size: s.customers,
    revenue: s.revenue,
  }))
  const treemapColors = customers.segments.map((s) => SEGMENT_COLORS[s.segment] ?? '#6366f1')

  // Bubble chart coordinates computed cleanly in SVG for crisp sizing (no overlap)
  const totalRevMax = Math.max(...customers.segments.map((s) => s.revenue), 1)
  const bubbleLayout = customers.segments.map((s, idx) => {
    const r = Math.max(26, Math.sqrt(s.revenue / totalRevMax) * 62)
    const positions = [
      [110, 82],
      [210, 128],
      [330, 88],
      [170, 200],
      [300, 195],
    ]
    const [cx, cy] = positions[idx % positions.length]
    return { ...s, cx, cy, r, color: SEGMENT_COLORS[s.segment] ?? '#8b5cf6' }
  })

  // Heatmap lookup
  const cellMap = new Map<string, { count: number; revenue: number }>()
  let maxCellCount = 1
  for (const c of customers.heatmap.cells) {
    cellMap.set(`${c.frequency}|${c.monetary}`, { count: c.count, revenue: c.revenue })
    if (c.count > maxCellCount) maxCellCount = c.count
  }

  const maxSegCust = Math.max(...customers.segments.map((s) => s.customers), 1)
  const maxSegRev = Math.max(...customers.segments.map((s) => s.revenue), 1)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12px] text-[#9aa1b8]">
          Total <strong className="text-white">{formatNumber(customers.totalCustomers)}</strong>{' '}
          unique customers (grouped by <code className="text-violet-300">customer_unique_id</code>) ·
          Top 20% spend threshold:{' '}
          <strong className="text-amber-300">{formatBRL(customers.top20SpendThreshold)}</strong>
        </div>
        <PhaseBadge label="RFM Rules · Exact Spec B5/Step 5" tone="live" />
      </div>

      {/* Row 1: RFM Treemap + Segment Bubble Chart */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="RFM Segment Treemap"
          subtitle="Area proportional to unique customer count"
          className="xl:col-span-7"
        >
          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <Treemap
                data={treemapData}
                dataKey="size"
                aspectRatio={4 / 3}
                isAnimationActive={false}
                content={<CustomTreemapCell colors={treemapColors} />}
              >
                <Tooltip
                  contentStyle={ChartTooltipStyle}
                  formatter={(v: number) => [formatNumber(v), 'Customers']}
                />
              </Treemap>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="RFM Segment Value Bubbles"
          subtitle="Bubble area proportional to total segment revenue"
          className="xl:col-span-5"
        >
          <div className="flex h-[270px] items-center justify-center">
            <svg viewBox="0 0 430 265" className="h-full w-full">
              {bubbleLayout.map((b) => (
                <g key={b.segment} className="transition-opacity hover:opacity-100" opacity={0.92}>
                  <circle
                    cx={b.cx}
                    cy={b.cy}
                    r={b.r}
                    fill={b.color}
                    fillOpacity={0.22}
                    stroke={b.color}
                    strokeWidth={2}
                  />
                  <text
                    x={b.cx}
                    y={b.cy - 5}
                    textAnchor="middle"
                    fill="#eef0f8"
                    fontSize={b.r > 40 ? 11 : 9.5}
                    fontWeight={600}
                  >
                    {b.segment.split(' ')[0]}
                  </text>
                  <text
                    x={b.cx}
                    y={b.cy + 11}
                    textAnchor="middle"
                    fill={b.color}
                    fontSize={b.r > 40 ? 11 : 9}
                    fontWeight={600}
                  >
                    {formatBRL(b.revenue, true)}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        </SectionCard>
      </div>

      {/* Row 2: Breakdown Table + Monetary x Frequency Heatmap Matrix */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="RFM Segment Breakdown"
          subtitle="One segment per customer (rules applied in spec order)"
          className="xl:col-span-6"
          right={
            !summaryOnly && (
              <button
                onClick={() =>
                  exportToCsv(
                    'olist_rfm_segments.csv',
                    customers.segments as unknown as Array<Record<string, unknown>>,
                  )
                }
                className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-[#c7cde0] hover:bg-white/[0.08]"
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </button>
            )
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[10.5px] font-semibold text-[#6f7792] uppercase">
                  <th className="py-2 pr-3">Segment</th>
                  <th className="py-2 pr-3">Customers</th>
                  <th className="py-2 pr-3">Revenue</th>
                  <th className="py-2 pr-2 text-right">Avg Recency</th>
                  <th className="py-2 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {customers.segments.map((s) => {
                  const color = SEGMENT_COLORS[s.segment] ?? '#8b5cf6'
                  return (
                    <tr key={s.segment} className="hover:bg-white/[0.025]">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2 font-medium text-white">
                          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
                          {s.segment}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums w-12 text-[#eef0f8]">
                            {formatNumber(s.customers)}
                          </span>
                          <div className="h-2 w-16 overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${(s.customers / maxSegCust) * 100}%`,
                                background: color,
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums w-16 text-[#eef0f8]">
                            {formatBRL(s.revenue, true)}
                          </span>
                          <div className="h-2 w-16 overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${(s.revenue / maxSegRev) * 100}%`,
                                background: color,
                                opacity: 0.8,
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="tabular-nums py-2.5 pr-2 text-right text-[#9aa1b8]">
                        {s.avgRecency}d
                      </td>
                      <td className="tabular-nums py-2.5 text-right text-amber-300">
                        {s.avgReview.toFixed(2)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>

        <SectionCard
          title="Customers by Monetary Value & Frequency"
          subtitle="Log-scaled density matrix across all delivered customers"
          className="xl:col-span-6"
        >
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-1 text-[11px]">
              <thead>
                <tr>
                  <th className="py-1 text-left text-[10px] font-medium text-[#6f7792]">Freq \ Spend</th>
                  {customers.heatmap.monLabels.map((ml) => (
                    <th key={ml} className="py-1 text-center text-[10px] font-medium text-[#9aa1b8]">
                      {ml}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {customers.heatmap.freqLabels.map((fl) => (
                  <tr key={fl}>
                    <td className="whitespace-nowrap pr-2 font-medium text-[#c7cde0]">{fl}</td>
                    {customers.heatmap.monLabels.map((ml) => {
                      const cell = cellMap.get(`${fl}|${ml}`) ?? { count: 0, revenue: 0 }
                      // Log scale makes low-frequency/high-frequency skew legible
                      const intensity =
                        cell.count > 0 ? Math.log10(cell.count + 1) / Math.log10(maxCellCount + 1) : 0
                      return (
                        <td
                          key={ml}
                          title={`${fl} · ${ml}: ${formatNumber(cell.count)} customers (${formatBRL(cell.revenue)})`}
                          className="tabular-nums h-11 min-w-[60px] rounded-md text-center font-medium transition hover:ring-1 hover:ring-violet-300"
                          style={{
                            backgroundColor:
                              cell.count > 0
                                ? `rgba(139, 92, 246, ${0.12 + intensity * 0.72})`
                                : 'rgba(255,255,255,0.025)',
                            color: intensity > 0.45 ? '#ffffff' : cell.count > 0 ? '#d8dcf0' : '#4f566e',
                          }}
                        >
                          {cell.count > 0 ? formatNumber(cell.count, true) : '—'}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>

      {/* Row 3: 3 RFM Histograms */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionCard title="Recency of Last Order" subtitle="Days since purchase vs. 31 Aug 2018">
          <div className="h-[200px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={customers.histograms.recency} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#7c849e', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => formatNumber(v, true)} tick={{ fill: '#7c849e', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={ChartTooltipStyle} formatter={(v: number) => [formatNumber(v), 'Customers']} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  {customers.histograms.recency.map((_, i) => (
                    <Cell key={i} fill={i <= 1 ? '#2dd4bf' : i <= 3 ? '#8b5cf6' : '#f59e0b'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard title="Order Frequency" subtitle="Total delivered orders per customer">
          <div className="h-[200px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={customers.histograms.frequency} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#7c849e', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => formatNumber(v, true)} tick={{ fill: '#7c849e', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={ChartTooltipStyle} formatter={(v: number) => [formatNumber(v), 'Customers']} />
                <Bar dataKey="count" fill="#38bdf8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard title="Monetary Value Distribution" subtitle="Total delivered spend per customer">
          <div className="h-[200px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={customers.histograms.monetary} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#7c849e', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => formatNumber(v, true)} tick={{ fill: '#7c849e', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={ChartTooltipStyle} formatter={(v: number) => [formatNumber(v), 'Customers']} />
                <Bar dataKey="count" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>
      </div>
    </div>
  )
}
