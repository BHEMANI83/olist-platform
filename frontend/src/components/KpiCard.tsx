import React from 'react'
import { ResponsiveContainer, AreaChart, Area } from 'recharts'
import { TrendingUp, TrendingDown } from 'lucide-react'

interface KpiCardProps {
  label: string
  value: string
  sublabel?: string
  deltaPct?: number | null
  deltaLabel?: string
  icon: React.ReactNode
  accent?: string
  sparkData?: number[]
  badge?: string
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  sublabel,
  deltaPct,
  deltaLabel,
  icon,
  accent = '#8b5cf6',
  sparkData,
  badge,
}) => {
  const isPositive = deltaPct != null && deltaPct >= 0
  const chartData = sparkData?.map((v, i) => ({ i, v })) ?? []
  const gradId = `spark-${label.replace(/[^a-zA-Z0-9]/g, '')}`

  return (
    <div className="card-surface card-surface-hover relative overflow-hidden p-4 transition-colors duration-200">
      <div
        className="pointer-events-none absolute -top-10 -right-10 h-24 w-24 rounded-full opacity-20 blur-2xl"
        style={{ background: accent }}
      />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-medium text-[#9aa1b8]">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-md border border-white/10"
            style={{ background: `${accent}1a`, color: accent }}
          >
            {icon}
          </span>
          <span>{label}</span>
        </div>
        {badge && (
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#9aa1b8]">
            {badge}
          </span>
        )}
      </div>

      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="tabular-nums truncate text-[22px] font-semibold tracking-tight text-white">
            {value}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            {deltaPct != null && (
              <span
                className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium tabular-nums ${
                  isPositive
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-rose-500/15 text-rose-400'
                }`}
              >
                {isPositive ? (
                  <TrendingUp className="h-3 w-3" />
                ) : (
                  <TrendingDown className="h-3 w-3" />
                )}
                {isPositive ? '+' : ''}
                {deltaPct.toFixed(1)}%
              </span>
            )}
            {(deltaLabel || sublabel) && (
              <span className="truncate text-[#666e88]">{deltaLabel ?? sublabel}</span>
            )}
          </div>
        </div>

        {chartData.length > 2 && (
          <div className="h-10 w-20 shrink-0 opacity-90">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={accent} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={accent} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <Area
                  type="monotone"
                  dataKey="v"
                  stroke={accent}
                  strokeWidth={1.75}
                  fill={`url(#${gradId})`}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  )
}
