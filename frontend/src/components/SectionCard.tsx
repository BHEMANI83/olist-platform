import React from 'react'

interface SectionCardProps {
  title: string
  subtitle?: string
  right?: React.ReactNode
  children: React.ReactNode
  className?: string
  variant?: 'default' | 'insight'
}

export const SectionCard: React.FC<SectionCardProps> = ({
  title,
  subtitle,
  right,
  children,
  className = '',
  variant = 'default',
}) => {
  return (
    <div
      className={`${variant === 'insight' ? 'card-insight' : 'card-surface'} flex flex-col p-5 ${className}`}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold tracking-tight text-white">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[12px] text-[#7c849e]">{subtitle}</p>}
        </div>
        {right && <div className="flex items-center gap-2">{right}</div>}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  )
}

export const PhaseBadge: React.FC<{ label: string; tone?: 'baseline' | 'live' | 'pending' }> = ({
  label,
  tone = 'baseline',
}) => {
  const styles = {
    baseline: 'border-amber-500/25 bg-amber-500/10 text-amber-300',
    live: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
    pending: 'border-violet-500/25 bg-violet-500/10 text-violet-300',
  }[tone]
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${styles}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          tone === 'live' ? 'bg-emerald-400' : tone === 'baseline' ? 'bg-amber-400' : 'bg-violet-400'
        }`}
      />
      {label}
    </span>
  )
}

export const ChartTooltipStyle: React.CSSProperties = {
  backgroundColor: '#11131e',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: '10px',
  boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
  color: '#eef0f8',
  fontSize: '12px',
  padding: '8px 12px',
}
