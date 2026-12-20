import type { PageId, RoleId } from '../types/data'

export interface RoleMeta {
  id: RoleId
  label: string
  description: string
  pages: PageId[]
  customersSummaryOnly?: boolean
  canExport: boolean
  canRunPipeline: boolean
  canManageUsers: boolean
}

// Mirrors the exact RBAC matrix in PROJECT_SPEC (1).md section B3
export const ROLES: Record<RoleId, RoleMeta> = {
  admin: {
    id: 'admin',
    label: 'Admin',
    description: 'Full access, user management, audit logs & pipeline execution',
    pages: ['overview', 'sales', 'customers', 'churn', 'forecasts', 'reviews', 'recommendations', 'admin'],
    canExport: true,
    canRunPipeline: true,
    canManageUsers: true,
  },
  executive: {
    id: 'executive',
    label: 'Executive',
    description: 'KPI overview, sales, forecasts, reviews & customer summary',
    pages: ['overview', 'sales', 'customers', 'forecasts', 'reviews'],
    customersSummaryOnly: true,
    canExport: true,
    canRunPipeline: false,
    canManageUsers: false,
  },
  sales_product: {
    id: 'sales_product',
    label: 'Sales & Product',
    description: 'Sales, products, forecasts, reviews & recommendations',
    pages: ['overview', 'sales', 'forecasts', 'reviews', 'recommendations'],
    canExport: true,
    canRunPipeline: false,
    canManageUsers: false,
  },
  marketing_crm: {
    id: 'marketing_crm',
    label: 'Marketing & CRM',
    description: 'Overview, RFM segments, churn retention, reviews & recommendations',
    pages: ['overview', 'customers', 'churn', 'reviews', 'recommendations'],
    canExport: true,
    canRunPipeline: false,
    canManageUsers: false,
  },
  analyst: {
    id: 'analyst',
    label: 'Analyst',
    description: 'All analytics screens, model metrics & pipeline control',
    pages: ['overview', 'sales', 'customers', 'churn', 'forecasts', 'reviews', 'recommendations', 'admin'],
    canExport: true,
    canRunPipeline: true,
    canManageUsers: false,
  },
}

export const ROLE_LIST = Object.values(ROLES)
