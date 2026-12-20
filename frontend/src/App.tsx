import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Sparkles, LogIn, LogOut, Wifi } from 'lucide-react'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { UploadModal } from './components/UploadModal'
import { LoginModal } from './components/LoginModal'
import { OverviewPage } from './pages/OverviewPage'
import { SalesProductsPage } from './pages/SalesProductsPage'
import { CustomersRfmPage } from './pages/CustomersRfmPage'
import { ChurnRiskPage } from './pages/ChurnRiskPage'
import { ForecastsPage } from './pages/ForecastsPage'
import { ReviewsSentimentPage } from './pages/ReviewsSentimentPage'
import { RecommendationsPage } from './pages/RecommendationsPage'
import { AdminPipelinePage } from './pages/AdminPipelinePage'
import { AiAssistantDrawer } from './pages/AiAssistantDrawer'
import {
  computeFilteredMetrics,
  meta as staticMeta,
} from './services/dataService'
import { ROLES } from './services/permissions'
import { apiFetch, connectEventsSocket, getStoredToken, setStoredToken } from './services/api'
import type { FilterState, PageId, RoleId } from './types/data'

const PAGE_TITLES: Record<PageId, { title: string; subtitle: string; showFilters: boolean }> = {
  overview: {
    title: 'Executive Overview',
    subtitle: 'Revenue, orders, delivery health & AI-grounded business insights',
    showFilters: true,
  },
  sales: {
    title: 'Sales & Products',
    subtitle: 'Top & bottom products, categories, payment methods & regional late rates',
    showFilters: true,
  },
  customers: {
    title: 'Customer Analytics & RFM',
    subtitle: 'Customer segmentation, monetary-frequency matrix & behavioral distributions',
    showFilters: false,
  },
  churn: {
    title: 'Churn Prediction & CLV',
    subtitle: 'Time-split ML repeat probability ranking & 180-day lifetime value',
    showFilters: false,
  },
  forecasts: {
    title: 'Sales & Demand Forecasts',
    subtitle: 'ETS & LightGBM weekly projections vs. 4-week moving average baseline',
    showFilters: false,
  },
  reviews: {
    title: 'Reviews & Sentiment AI',
    subtitle: 'Text-only Portuguese NLP sentiment trend, complaint themes & live scorer',
    showFilters: false,
  },
  recommendations: {
    title: 'Product Recommendations',
    subtitle: 'Co-purchase affinity & category popularity personalized top-10 lists',
    showFilters: false,
  },
  admin: {
    title: 'Pipeline, Models & Admin',
    subtitle: 'Real-time ingestion trigger, model registry, actions, users & audit log',
    showFilters: false,
  },
}

interface AuthUser {
  id: number
  email: string
  full_name: string
  role: RoleId
  permissions: string[]
}

export const App: React.FC = () => {
  const [activePage, setActivePage] = useState<PageId>('overview')
  const [role, setRole] = useState<RoleId>('admin')
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [wsConnected, setWsConnected] = useState(false)
  const [liveToast, setLiveToast] = useState<string | null>(null)

  const [liveMeta, setLiveMeta] = useState<{
    analysisDate: string
    months: string[]
    states: string[]
    categories: string[]
    totalRevenue: number
    totalOrders: number
  } | null>(null)

  const [liveOverview, setLiveOverview] = useState<{
    kpis: {
      revenue: number
      freight: number
      orders: number
      units: number
      aov: number
      onTimeRate: number
      avgDeliveryDays: number
      avgReview: number
      revenueDeltaPct: number | null
      ordersDeltaPct: number | null
    }
    monthly: Array<{ month: string; revenue: number; freight: number; orders: number; units: number; lateRate: number }>
    categories: Array<{ name: string; revenue: number; units: number; orders: number; share: number }>
    states: Array<{
      state: string
      revenue: number
      freight: number
      orders: number
      units: number
      lateRate: number
      avgDeliveryDays: number
      avgReview: number
    }>
  } | null>(null)

  const months = liveMeta?.months ?? staticMeta.filters.months
  const states = liveMeta?.states ?? staticMeta.filters.states
  const categories = liveMeta?.categories ?? staticMeta.filters.categories

  const [filters, setFilters] = useState<FilterState>({
    startMonth: staticMeta.filters.months[0],
    endMonth: staticMeta.filters.months[staticMeta.filters.months.length - 1],
    state: 'ALL',
    category: 'ALL',
  })

  const showToast = useCallback((msg: string) => {
    setLiveToast(msg)
    window.setTimeout(() => setLiveToast(null), 6500)
  }, [])

  // Restore session if token exists
  useEffect(() => {
    if (getStoredToken()) {
      apiFetch<AuthUser>('/api/auth/me')
        .then((u) => {
          setAuthUser(u)
          setRole(u.role)
        })
        .catch(() => setStoredToken(null))
    }
  }, [])

  // Load live meta from FastAPI
  useEffect(() => {
    apiFetch<{
      analysisDate: string
      summary: { revenue: number; orders: number }
      filters: { months: string[]; states: string[]; categories: string[] }
    }>('/api/meta')
      .then((res) => {
        setLiveMeta({
          analysisDate: res.analysisDate,
          months: res.filters.months,
          states: res.filters.states,
          categories: res.filters.categories,
          totalRevenue: res.summary.revenue,
          totalOrders: res.summary.orders,
        })
      })
      .catch(() => {})
  }, [refreshKey])

  // Load filtered live overview from FastAPI
  useEffect(() => {
    const p = new URLSearchParams({
      start_month: filters.startMonth,
      end_month: filters.endMonth,
      state: filters.state,
      category: filters.category,
    })
    apiFetch<typeof liveOverview>(`/api/overview?${p.toString()}`)
      .then((res) => setLiveOverview(res))
      .catch(() => {})
  }, [filters, refreshKey])

  // Connect real-time WebSocket push channel
  useEffect(() => {
    const cleanup = connectEventsSocket((evt) => {
      if (evt.type === 'connected') {
        setWsConnected(true)
      } else if (evt.type === 'data_updated') {
        setWsConnected(true)
        setRefreshKey((k) => k + 1)
        showToast(
          `Live update: +${String(evt.rows_added ?? 0)} orders ingested & ML models recalculated (${String(evt.model_version ?? '')}).`,
        )
      }
    })
    return cleanup
  }, [showToast])

  // Merge live API data onto FilteredMetrics interface (falls back cleanly to snapshot if API offline)
  const fallbackMetrics = useMemo(() => computeFilteredMetrics(filters), [filters])
  const metrics = useMemo(() => {
    if (!liveOverview) return fallbackMetrics
    return {
      revenue: liveOverview.kpis.revenue,
      freight: liveOverview.kpis.freight,
      orders: liveOverview.kpis.orders,
      units: liveOverview.kpis.units,
      aov: liveOverview.kpis.aov,
      onTimeRate: liveOverview.kpis.onTimeRate,
      avgDeliveryDays: liveOverview.kpis.avgDeliveryDays,
      avgReview: liveOverview.kpis.avgReview,
      prevRevenue: null,
      revenueDeltaPct: liveOverview.kpis.revenueDeltaPct,
      prevOrders: null,
      ordersDeltaPct: liveOverview.kpis.ordersDeltaPct,
      monthlySeries: liveOverview.monthly,
      categoryBreakdown: liveOverview.categories,
      stateBreakdown: liveOverview.states,
      isCategoryFiltered: filters.category !== 'ALL',
    }
  }, [liveOverview, fallbackMetrics, filters.category])

  // Enforce RBAC when switching role
  const handleRoleChange = (nextRole: RoleId) => {
    setRole(nextRole)
    if (!ROLES[nextRole].pages.includes(activePage)) {
      setActivePage('overview')
    }
  }

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    setStoredToken(null)
    setAuthUser(null)
  }

  const pageMeta = PAGE_TITLES[activePage]
  const dataDate = liveMeta?.analysisDate ?? staticMeta.analysisDate

  return (
    <div className="flex min-h-screen bg-[#090a10] text-[#eef0f8]">
      <Sidebar
        activePage={activePage}
        role={role}
        onSelect={setActivePage}
        onOpenUpload={() => setUploadOpen(true)}
        dataDate={dataDate}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          title={pageMeta.title}
          subtitle={pageMeta.subtitle}
          filters={filters}
          months={months}
          states={states}
          categories={categories}
          role={role}
          onChangeFilters={setFilters}
          onChangeRole={handleRoleChange}
          showFilters={pageMeta.showFilters}
        />

        {/* Compact Live Connection & Auth Utility Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.04] bg-[#0b0c13]/70 px-6 py-2 text-[11px]">
          <div className="flex items-center gap-3 text-[#7c849e]">
            <span className="inline-flex items-center gap-1.5">
              <Wifi className={`h-3 w-3 ${wsConnected ? 'text-emerald-400' : 'text-amber-400'}`} />
              {wsConnected ? (
                <span className="text-emerald-300">Live WebSocket Connected</span>
              ) : (
                <span>Connecting to live backend...</span>
              )}
            </span>
            {liveMeta && (
              <span className="tabular-nums hidden sm:inline">
                DB Total: <strong className="text-[#eef0f8]">R${liveMeta.totalRevenue.toLocaleString()}</strong> ·{' '}
                {liveMeta.totalOrders.toLocaleString()} orders
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setAiOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/35 bg-violet-500/15 px-3 py-1 font-medium text-violet-200 transition hover:bg-violet-500/25"
            >
              <Sparkles className="h-3 w-3" /> Ask AI Copilot
            </button>
            {authUser ? (
              <button
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3 py-1 text-[#c7cde0] hover:bg-white/[0.08]"
              >
                <LogOut className="h-3 w-3" /> {authUser.full_name.split(' ')[0]} ({authUser.role})
              </button>
            ) : (
              <button
                onClick={() => setLoginOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3 py-1 text-[#c7cde0] hover:bg-white/[0.08]"
              >
                <LogIn className="h-3 w-3" /> Sign In
              </button>
            )}
          </div>
        </div>

        <main className="flex-1 p-5 lg:p-6">
          {activePage === 'overview' && <OverviewPage metrics={metrics} onNavigate={setActivePage} />}
          {activePage === 'sales' && <SalesProductsPage metrics={metrics} />}
          {activePage === 'customers' && <CustomersRfmPage summaryOnly={ROLES[role].customersSummaryOnly} />}
          {activePage === 'churn' && <ChurnRiskPage refreshKey={refreshKey} />}
          {activePage === 'forecasts' && <ForecastsPage refreshKey={refreshKey} />}
          {activePage === 'reviews' && <ReviewsSentimentPage refreshKey={refreshKey} />}
          {activePage === 'recommendations' && <RecommendationsPage refreshKey={refreshKey} />}
          {activePage === 'admin' && (
            <AdminPipelinePage
              refreshKey={refreshKey}
              onDataChanged={() => setRefreshKey((k) => k + 1)}
              canManageUsers={ROLES[role].canManageUsers}
              isAuthenticated={authUser !== null}
            />
          )}
        </main>
      </div>

      {/* Modals & Drawers */}
      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={(msg) => {
          setRefreshKey((k) => k + 1)
          showToast(msg)
        }}
      />
      <LoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLoggedIn={(u) => {
          setAuthUser(u)
          setRole(u.role)
          showToast(`Signed in as ${u.full_name} (${u.role})`)
        }}
      />
      <AiAssistantDrawer open={aiOpen} onClose={() => setAiOpen(false)} />

      {/* Live Toast */}
      {liveToast && (
        <div className="fixed right-5 bottom-5 z-50 max-w-sm rounded-xl border border-emerald-500/35 bg-[#0f171a]/95 px-4 py-3 text-[12.5px] text-emerald-200 shadow-2xl backdrop-blur">
          {liveToast}
        </div>
      )}
    </div>
  )
}

export default App
