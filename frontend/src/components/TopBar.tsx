import React from 'react'
import { Calendar, MapPin, Tag, RotateCcw, UserCheck } from 'lucide-react'
import type { FilterState, RoleId } from '../types/data'
import { ROLE_LIST } from '../services/permissions'
import { formatMonthShort } from '../utils/format'

interface TopBarProps {
  title: string
  subtitle: string
  filters: FilterState
  months: string[]
  states: string[]
  categories: string[]
  role: RoleId
  onChangeFilters: (next: FilterState) => void
  onChangeRole: (role: RoleId) => void
  showFilters: boolean
}

export const TopBar: React.FC<TopBarProps> = ({
  title,
  subtitle,
  filters,
  months,
  states,
  categories,
  role,
  onChangeFilters,
  onChangeRole,
  showFilters,
}) => {
  const isFiltered =
    filters.startMonth !== months[0] ||
    filters.endMonth !== months[months.length - 1] ||
    filters.state !== 'ALL' ||
    filters.category !== 'ALL'

  const resetFilters = () =>
    onChangeFilters({
      startMonth: months[0],
      endMonth: months[months.length - 1],
      state: 'ALL',
      category: 'ALL',
    })

  return (
    <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-[#090a10]/85 px-6 py-3.5 backdrop-blur-md">
      <div>
        <h1 className="text-[19px] font-semibold tracking-tight text-white">{title}</h1>
        <p className="text-[12px] text-[#7c849e]">{subtitle}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {showFilters && (
          <>
            {/* Date Range */}
            <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#12141e] px-2.5 py-1.5 text-[12px]">
              <Calendar className="h-3.5 w-3.5 text-violet-400" />
              <select
                aria-label="Start month"
                value={filters.startMonth}
                onChange={(e) => {
                  const start = e.target.value
                  onChangeFilters({
                    ...filters,
                    startMonth: start,
                    endMonth: start > filters.endMonth ? start : filters.endMonth,
                  })
                }}
                className="bg-transparent text-[#eef0f8] outline-none"
              >
                {months.map((m) => (
                  <option key={m} value={m} className="bg-[#12141e]">
                    {formatMonthShort(m)}
                  </option>
                ))}
              </select>
              <span className="text-[#5e6680]">–</span>
              <select
                aria-label="End month"
                value={filters.endMonth}
                onChange={(e) => {
                  const end = e.target.value
                  onChangeFilters({
                    ...filters,
                    endMonth: end,
                    startMonth: end < filters.startMonth ? end : filters.startMonth,
                  })
                }}
                className="bg-transparent text-[#eef0f8] outline-none"
              >
                {months.map((m) => (
                  <option key={m} value={m} className="bg-[#12141e]">
                    {formatMonthShort(m)}
                  </option>
                ))}
              </select>
            </div>

            {/* State */}
            <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#12141e] px-2.5 py-1.5 text-[12px]">
              <MapPin className="h-3.5 w-3.5 text-teal-400" />
              <select
                aria-label="State filter"
                value={filters.state}
                onChange={(e) => onChangeFilters({ ...filters, state: e.target.value })}
                className="bg-transparent text-[#eef0f8] outline-none"
              >
                <option value="ALL" className="bg-[#12141e]">
                  All States
                </option>
                {states.map((s) => (
                  <option key={s} value={s} className="bg-[#12141e]">
                    {s}
                  </option>
                ))}
              </select>
            </div>

            {/* Category */}
            <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#12141e] px-2.5 py-1.5 text-[12px]">
              <Tag className="h-3.5 w-3.5 text-sky-400" />
              <select
                aria-label="Category filter"
                value={filters.category}
                onChange={(e) => onChangeFilters({ ...filters, category: e.target.value })}
                className="max-w-[160px] bg-transparent text-[#eef0f8] outline-none"
              >
                <option value="ALL" className="bg-[#12141e]">
                  All Categories
                </option>
                {categories.map((c) => (
                  <option key={c} value={c} className="bg-[#12141e]">
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {isFiltered && (
              <button
                onClick={resetFilters}
                className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-[12px] text-[#c7cde0] transition hover:bg-white/[0.08]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </>
        )}

        {/* Role preview switcher (wired to bcrypt JWT auth in Phase 2) */}
        <div
          className="flex items-center gap-1.5 rounded-lg border border-violet-500/25 bg-violet-500/10 px-2.5 py-1.5 text-[12px]"
          title="Role preview (real auth & RBAC wired in Phase 2)"
        >
          <UserCheck className="h-3.5 w-3.5 text-violet-300" />
          <select
            aria-label="Active role preview"
            value={role}
            onChange={(e) => onChangeRole(e.target.value as RoleId)}
            className="bg-transparent font-medium text-violet-100 outline-none"
          >
            {ROLE_LIST.map((r) => (
              <option key={r.id} value={r.id} className="bg-[#12141e] text-[#eef0f8]">
                {r.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </header>
  )
}
