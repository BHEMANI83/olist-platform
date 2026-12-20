/**
 * Phase 1 Data Service Layer.
 *
 * Reads the deterministic static snapshot computed from the real Olist CSV files
 * in D:\ecommerce\archive. Designed so Phase 2 (FastAPI backend + PostgreSQL) can
 * swap these functions to fetch(`/api/...`) without modifying dashboard components.
 */

import metaJson from '../data/snapshot/meta.json'
import salesCubeJson from '../data/snapshot/sales_cube.json'
import trendsJson from '../data/snapshot/trends.json'
import overviewJson from '../data/snapshot/overview.json'
import customersJson from '../data/snapshot/customers.json'
import reviewsJson from '../data/snapshot/reviews.json'
import recommendationsJson from '../data/snapshot/recommendations.json'

import type {
  CustomersSnapshot,
  FilterState,
  MetaSnapshot,
  OverviewSnapshot,
  RecommendationsSnapshot,
  ReviewsSnapshot,
  SalesCubeSnapshot,
  TrendsSnapshot,
} from '../types/data'

export const meta = metaJson as MetaSnapshot
export const salesCube = salesCubeJson as SalesCubeSnapshot
export const trends = trendsJson as TrendsSnapshot
export const overview = overviewJson as OverviewSnapshot
export const customers = customersJson as CustomersSnapshot
export const reviews = reviewsJson as ReviewsSnapshot
export const recommendations = recommendationsJson as RecommendationsSnapshot

export interface FilteredMetrics {
  revenue: number
  freight: number
  orders: number
  units: number
  aov: number
  onTimeRate: number
  avgDeliveryDays: number
  avgReview: number
  prevRevenue: number | null
  revenueDeltaPct: number | null
  prevOrders: number | null
  ordersDeltaPct: number | null
  monthlySeries: Array<{
    month: string
    revenue: number
    freight: number
    orders: number
    units: number
    lateRate: number
  }>
  categoryBreakdown: Array<{ name: string; revenue: number; units: number; orders: number; share: number }>
  stateBreakdown: Array<{
    state: string
    revenue: number
    freight: number
    orders: number
    units: number
    lateRate: number
    avgDeliveryDays: number
    avgReview: number
  }>
  isCategoryFiltered: boolean
}

export function computeFilteredMetrics(filters: FilterState): FilteredMetrics {
  const { startMonth, endMonth, state, category } = filters
  const isStateFiltered = state !== 'ALL'
  const isCategoryFiltered = category !== 'ALL'

  // Filter rows from the exact (month, state) rollup for order/delivery/review fidelity
  const msRows = salesCube.byMonthState.filter(
    (r) => r.m >= startMonth && r.m <= endMonth && (!isStateFiltered || r.s === state),
  )

  // Filter category cube
  const catRows = salesCube.byCat.filter(
    (r) =>
      r.m >= startMonth &&
      r.m <= endMonth &&
      (!isStateFiltered || r.s === state) &&
      (!isCategoryFiltered || r.c === category),
  )

  // Compute totals (if category is filtered, use catRows; otherwise exact msRows to prevent order double-counting)
  let revenue = 0
  let freight = 0
  let units = 0
  let orders = 0
  let lateOrders = 0
  let evalOrders = 0
  let ddSum = 0
  let revSum = 0
  let revCnt = 0

  for (const r of msRows) {
    lateOrders += r.lo
    evalOrders += r.eo
    ddSum += r.dd
    revSum += r.rs
    revCnt += r.rc
    if (!isCategoryFiltered) {
      revenue += r.r
      freight += r.f
      units += r.u
      orders += r.o
    }
  }
  if (isCategoryFiltered) {
    for (const r of catRows) {
      revenue += r.r
      freight += r.f
      units += r.u
      orders += r.o
    }
  }

  // Monthly time series
  const monthsInWindow = meta.filters.months.filter((m) => m >= startMonth && m <= endMonth)
  const monthMap = new Map<
    string,
    { revenue: number; freight: number; orders: number; units: number; lo: number; eo: number }
  >()
  for (const m of monthsInWindow) {
    monthMap.set(m, { revenue: 0, freight: 0, orders: 0, units: 0, lo: 0, eo: 0 })
  }
  for (const r of msRows) {
    const bucket = monthMap.get(r.m)
    if (!bucket) continue
    bucket.lo += r.lo
    bucket.eo += r.eo
    if (!isCategoryFiltered) {
      bucket.revenue += r.r
      bucket.freight += r.f
      bucket.orders += r.o
      bucket.units += r.u
    }
  }
  if (isCategoryFiltered) {
    for (const r of catRows) {
      const bucket = monthMap.get(r.m)
      if (!bucket) continue
      bucket.revenue += r.r
      bucket.freight += r.f
      bucket.orders += r.o
      bucket.units += r.u
    }
  }
  const monthlySeries = monthsInWindow.map((m) => {
    const b = monthMap.get(m)!
    return {
      month: m,
      revenue: Math.round(b.revenue * 100) / 100,
      freight: Math.round(b.freight * 100) / 100,
      orders: b.orders,
      units: b.units,
      lateRate: b.eo > 0 ? Math.round((b.lo / b.eo) * 1000) / 10 : 0,
    }
  })

  // Compare first half vs second half of the selected window for an honest period delta
  let prevRevenue: number | null = null
  let revenueDeltaPct: number | null = null
  let prevOrders: number | null = null
  let ordersDeltaPct: number | null = null
  if (monthlySeries.length >= 4) {
    const half = Math.floor(monthlySeries.length / 2)
    const first = monthlySeries.slice(0, half)
    const second = monthlySeries.slice(monthlySeries.length - half)
    const r1 = first.reduce((acc, d) => acc + d.revenue, 0)
    const r2 = second.reduce((acc, d) => acc + d.revenue, 0)
    const o1 = first.reduce((acc, d) => acc + d.orders, 0)
    const o2 = second.reduce((acc, d) => acc + d.orders, 0)
    prevRevenue = r1
    prevOrders = o1
    revenueDeltaPct = r1 > 0 ? Math.round(((r2 - r1) / r1) * 1000) / 10 : null
    ordersDeltaPct = o1 > 0 ? Math.round(((o2 - o1) / o1) * 1000) / 10 : null
  }

  // Category breakdown (respects date + state filters, shows all categories for context)
  const catAll = salesCube.byCat.filter(
    (r) => r.m >= startMonth && r.m <= endMonth && (!isStateFiltered || r.s === state),
  )
  const catMap = new Map<string, { revenue: number; units: number; orders: number }>()
  for (const r of catAll) {
    const cur = catMap.get(r.c) ?? { revenue: 0, units: 0, orders: 0 }
    cur.revenue += r.r
    cur.units += r.u
    cur.orders += r.o
    catMap.set(r.c, cur)
  }
  const catTotalRev = Array.from(catMap.values()).reduce((s, v) => s + v.revenue, 0)
  const categoryBreakdown = Array.from(catMap.entries())
    .map(([name, v]) => ({
      name,
      revenue: Math.round(v.revenue * 100) / 100,
      units: v.units,
      orders: v.orders,
      share: catTotalRev > 0 ? Math.round((v.revenue / catTotalRev) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue)

  // State breakdown
  const stateMap = new Map<
    string,
    { revenue: number; freight: number; orders: number; units: number; lo: number; eo: number; dd: number; rs: number; rc: number }
  >()
  for (const r of salesCube.byMonthState) {
    if (r.m < startMonth || r.m > endMonth) continue
    const cur = stateMap.get(r.s) ?? {
      revenue: 0,
      freight: 0,
      orders: 0,
      units: 0,
      lo: 0,
      eo: 0,
      dd: 0,
      rs: 0,
      rc: 0,
    }
    cur.lo += r.lo
    cur.eo += r.eo
    cur.dd += r.dd
    cur.rs += r.rs
    cur.rc += r.rc
    if (!isCategoryFiltered) {
      cur.revenue += r.r
      cur.freight += r.f
      cur.orders += r.o
      cur.units += r.u
    }
    stateMap.set(r.s, cur)
  }
  if (isCategoryFiltered) {
    for (const r of salesCube.byCat) {
      if (r.m < startMonth || r.m > endMonth || r.c !== category) continue
      const cur = stateMap.get(r.s)
      if (!cur) continue
      cur.revenue += r.r
      cur.freight += r.f
      cur.orders += r.o
      cur.units += r.u
    }
  }
  const stateBreakdown = Array.from(stateMap.entries())
    .map(([st, v]) => ({
      state: st,
      revenue: Math.round(v.revenue * 100) / 100,
      freight: Math.round(v.freight * 100) / 100,
      orders: v.orders,
      units: v.units,
      lateRate: v.eo > 0 ? Math.round((v.lo / v.eo) * 1000) / 10 : 0,
      avgDeliveryDays: v.eo > 0 ? Math.round((v.dd / v.eo) * 10) / 10 : 0,
      avgReview: v.rc > 0 ? Math.round((v.rs / v.rc) * 100) / 100 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue)

  return {
    revenue,
    freight,
    orders,
    units,
    aov: orders > 0 ? revenue / orders : 0,
    onTimeRate: evalOrders > 0 ? (1 - lateOrders / evalOrders) * 100 : 0,
    avgDeliveryDays: evalOrders > 0 ? ddSum / evalOrders : 0,
    avgReview: revCnt > 0 ? revSum / revCnt : 0,
    prevRevenue,
    revenueDeltaPct,
    prevOrders,
    ordersDeltaPct,
    monthlySeries,
    categoryBreakdown,
    stateBreakdown,
    isCategoryFiltered,
  }
}
