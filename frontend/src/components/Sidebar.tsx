import React from 'react'
import {
  LayoutDashboard,
  ShoppingBag,
  Users,
  ShieldAlert,
  TrendingUp,
  MessageSquareText,
  Sparkles,
  Settings,
  Database,
  Lock,
} from 'lucide-react'
import type { PageId, RoleId } from '../types/data'
import { ROLES } from '../services/permissions'

interface SidebarProps {
  activePage: PageId
  role: RoleId
  onSelect: (page: PageId) => void
  onOpenUpload: () => void
  dataDate: string
}

const NAV_ITEMS: Array<{
  id: PageId
  label: string
  icon: React.FC<{ className?: string }>
  group: 'core' | 'intelligence' | 'system'
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'core' },
  { id: 'sales', label: 'Sales & Products', icon: ShoppingBag, group: 'core' },
  { id: 'customers', label: 'Customers & RFM', icon: Users, group: 'core' },
  { id: 'churn', label: 'Churn Risk', icon: ShieldAlert, group: 'intelligence' },
  { id: 'forecasts', label: 'Forecasts', icon: TrendingUp, group: 'intelligence' },
  { id: 'reviews', label: 'Reviews & Sentiment', icon: MessageSquareText, group: 'intelligence' },
  { id: 'recommendations', label: 'Recommendations', icon: Sparkles, group: 'intelligence' },
  { id: 'admin', label: 'Pipeline & Admin', icon: Settings, group: 'system' },
]

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  role,
  onSelect,
  onOpenUpload,
  dataDate,
}) => {
  const allowed = new Set(ROLES[role].pages)

  const renderGroup = (group: 'core' | 'intelligence' | 'system', heading: string) => {
    const items = NAV_ITEMS.filter((it) => it.group === group)
    return (
      <div className="mb-5">
        <div className="mb-2 px-3 text-[10px] font-semibold tracking-[0.12em] text-[#5e6680] uppercase">
          {heading}
        </div>
        <div className="space-y-0.5">
          {items.map((item) => {
            const Icon = item.icon
            const isAllowed = allowed.has(item.id)
            const isActive = activePage === item.id
            return (
              <button
                key={item.id}
                disabled={!isAllowed}
                onClick={() => isAllowed && onSelect(item.id)}
                title={!isAllowed ? `Restricted for ${ROLES[role].label} role` : item.label}
                className={`group flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-violet-600/25 to-indigo-600/10 text-white shadow-[inset_2px_0_0_#8b5cf6]'
                    : isAllowed
                      ? 'text-[#9aa1b8] hover:bg-white/[0.04] hover:text-white'
                      : 'cursor-not-allowed text-[#42485c]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive
                      ? 'text-violet-400'
                      : isAllowed
                        ? 'text-[#6c7490] group-hover:text-[#c7cde0]'
                        : 'text-[#393f52]'
                  }`}
                />
                <span className="flex-1 truncate">{item.label}</span>
                {!isAllowed && <Lock className="h-3 w-3 text-[#4b5268]" />}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <aside className="sticky top-0 flex h-screen w-[240px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0b0c13] px-3 py-5">
      {/* Brand */}
      <div className="mb-6 flex items-center gap-2.5 px-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 shadow-lg shadow-violet-500/25">
          <Sparkles className="h-4 w-4 text-white" />
        </div>
        <div>
          <div className="text-[14px] font-semibold tracking-tight text-white">Olist IQ</div>
          <div className="text-[10px] font-medium text-[#6f7792]">Commerce Intelligence</div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto pr-0.5">
        {renderGroup('core', 'Analytics')}
        {renderGroup('intelligence', 'Predictive & AI')}
        {renderGroup('system', 'System')}
      </nav>

      {/* Bottom Data Status + Upload Trigger */}
      <div className="mt-4 space-y-2.5 border-t border-white/[0.06] pt-4">
        <button
          onClick={onOpenUpload}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-[12px] font-medium text-violet-200 transition hover:border-violet-400/50 hover:bg-violet-500/20"
        >
          <Database className="h-3.5 w-3.5" />
          Upload Data Batch
        </button>

        <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
          <div className="flex items-center justify-between text-[10px] font-medium text-[#7c849e]">
            <span>Snapshot Date</span>
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Real CSV
            </span>
          </div>
          <div className="mt-0.5 tabular-nums text-[12px] font-semibold text-[#eef0f8]">
            {dataDate}
          </div>
          <div className="mt-1 text-[10px] text-[#5e6680]">
            Phase 1 · Static snapshot
          </div>
        </div>
      </div>
    </aside>
  )
}
