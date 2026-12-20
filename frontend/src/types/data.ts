export type RoleId =
  | 'admin'
  | 'executive'
  | 'sales_product'
  | 'marketing_crm'
  | 'analyst'

export type PageId =
  | 'overview'
  | 'sales'
  | 'customers'
  | 'churn'
  | 'forecasts'
  | 'reviews'
  | 'recommendations'
  | 'admin'

export interface FilterState {
  startMonth: string
  endMonth: string
  state: string
  category: string
}

export interface MetaSnapshot {
  analysisDate: string
  modelingWindow: { start: string; end: string }
  rawDateRange: { start: string; end: string }
  rawCounts: Record<string, number>
  qualityNotes: {
    deliveredMissingDate: number
    ordersWithoutItems: number
    duplicateReviewIds: number
    productsMissingCategory: number
    allTimeDeliveredRevenue: number
    modelingWindowRevenue: number
  }
  summary: {
    revenue: number
    freight: number
    orders: number
    units: number
    customers: number
    aov: number
    repeatCustomers: number
    repeatRate: number
    onTimeRate: number
    lateOrders: number
    evaluatedDeliveries: number
    avgDeliveryDays: number
    avgReviewScore: number
  }
  filters: {
    months: string[]
    states: string[]
    categories: string[]
  }
  dataSource: string
}

export interface SalesCubeSnapshot {
  byCat: Array<{
    m: string // month
    s: string // state
    c: string // category group
    r: number // revenue
    f: number // freight
    u: number // units
    o: number // orders
  }>
  byMonthState: Array<{
    m: string
    s: string
    r: number
    f: number
    u: number
    o: number
    cu: number // customers
    lo: number // late orders
    eo: number // evaluated deliveries
    dd: number // delivery days sum
    rs: number // review sum
    rc: number // review count
  }>
  topCategories: string[]
}

export interface TrendsSnapshot {
  daily: Array<{ d: string; r: number; o: number; u: number }>
  weekly: Array<{ w: string; r: number; o: number; u: number; ma4: number | null }>
  baselineWapePct: number
  holdoutWindow: string
  categoryWeekly: {
    weeks: string[]
    series: Record<string, number[]>
  }
}

export interface ProductRow {
  productId: string
  shortId: string
  category: string
  revenue: number
  freight: number
  units: number
  orders: number
  avgPrice: number
  avgReview: number | null
}

export interface CategoryRow {
  category: string
  revenue: number
  freight: number
  units: number
  orders: number
  avgReview: number | null
}

export interface StateRow {
  state: string
  revenue: number
  freight: number
  orders: number
  customers: number
  units: number
  lateRate: number
  lateOrders: number
  evalOrders: number
  avgDeliveryDays: number | null
  avgReview: number | null
}

export interface OverviewSnapshot {
  orderStatus: Array<{ status: string; count: number }>
  payments: Array<{
    type: string
    value: number
    count: number
    avgInstallments: number
  }>
  topProducts: ProductRow[]
  bottomProducts: ProductRow[]
  topCategories: CategoryRow[]
  bottomCategories: CategoryRow[]
  states: StateRow[]
}

export interface CustomersSnapshot {
  totalCustomers: number
  totalValue: number
  top20SpendThreshold: number
  segments: Array<{
    segment: string
    customers: number
    revenue: number
    avgMonetary: number
    avgRecency: number
    avgFrequency: number
    avgReview: number
    shareCustomers: number
    shareRevenue: number
  }>
  riskBuckets: Array<{
    tier: 'Minimal' | 'Low' | 'Moderate' | 'Elevated' | 'High'
    customers: number
    valueAtRisk: number
    shareCustomers: number
    shareValue: number
    avgRecency: number
  }>
  histograms: {
    recency: Array<{ label: string; count: number }>
    frequency: Array<{ label: string; count: number }>
    monetary: Array<{ label: string; count: number }>
  }
  heatmap: {
    freqLabels: string[]
    monLabels: string[]
    cells: Array<{ frequency: string; monetary: string; count: number; revenue: number }>
  }
  retentionList: Array<{
    customerId: string
    shortId: string
    segment: string
    riskTier: 'Minimal' | 'Low' | 'Moderate' | 'Elevated' | 'High'
    recencyDays: number
    frequency: number
    monetary: number
    lastOrder: string
    state: string
    avgReview: number | null
  }>
}

export interface ReviewsSnapshot {
  totalReviews: number
  withComments: number
  negativeWithComments: number
  avgScore: number
  totals: { positive: number; neutral: number; negative: number }
  scoreDistribution: Array<{ score: number; count: number }>
  trend: Array<{
    month: string
    positive: number
    neutral: number
    negative: number
    total: number
    avgScore: number
    withComment: number
  }>
  themes: Array<{
    theme: string
    description: string
    count: number
    shareOfNegComments: number
    examples: Array<{
      score: number
      date: string
      category: string
      state: string
      message: string
    }>
  }>
}

export interface RecommendationsSnapshot {
  coPurchasePairs: Array<{ categoryA: string; categoryB: string; coOrders: number }>
  popularByCategory: Record<string, ProductRow[]>
  customerExamples: Array<{
    customerId: string
    shortId: string
    orders: number
    totalSpend: number
    boughtCategories: string[]
    recommended: Array<{
      productId: string
      shortId: string
      category: string
      price: number
      orders: number
      reason: string
    }>
  }>
  multiCategoryOrders: number
}
