import React, { useEffect, useState } from 'react'
import { CheckCircle2, XCircle, Play, Activity, Shield, PlusCircle } from 'lucide-react'
import { SectionCard, PhaseBadge } from '../components/SectionCard'
import { apiFetch } from '../services/api'

interface ModelRun {
  run_id: string
  model_name: string
  version: string
  algorithm: string
  train_window: string
  eval_window: string
  baseline_name: string
  metrics: Record<string, unknown>
  created_at: string
}

interface PipelineRun {
  run_id: string
  trigger_type: string
  status: string
  stage: string
  rows_ingested: number
  duration_sec: number
  notes: string
  started_at: string
}

interface ActionItem {
  action_key: string
  title: string
  category: string
  impact: string
  status: 'pending' | 'accepted' | 'dismissed'
  updated_by: string
}

interface AuditEntry {
  id: number
  user_email: string
  role: string
  action: string
  detail: string
  created_at: string
}

interface UserRow {
  id: number
  email: string
  full_name: string
  role: string
  is_active: number
  failed_attempts: number
}

export const AdminPipelinePage: React.FC<{
  refreshKey: number
  onDataChanged: () => void
  canManageUsers: boolean
  isAuthenticated: boolean
}> = ({ refreshKey, onDataChanged, canManageUsers, isAuthenticated }) => {
  const [models, setModels] = useState<ModelRun[]>([])
  const [pipelineRuns, setPipelineRuns] = useState<PipelineRun[]>([])
  const [actions, setActions] = useState<ActionItem[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [users, setUsers] = useState<UserRow[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [samplePrice, setSamplePrice] = useState(320)
  const [sampleState, setSampleState] = useState('SP')
  const [sampleCount, setSampleCount] = useState(5)

  const loadAll = () => {
    apiFetch<{ modelRuns: ModelRun[]; pipelineRuns: PipelineRun[] }>('/api/admin/models')
      .then((res) => {
        setModels(res.modelRuns)
        setPipelineRuns(res.pipelineRuns)
      })
      .catch(() => {})

    apiFetch<ActionItem[]>('/api/actions')
      .then(setActions)
      .catch(() => {})

    if (canManageUsers && isAuthenticated) {
      apiFetch<AuditEntry[]>('/api/admin/audit-log?limit=25').then(setAudit).catch(() => {})
      apiFetch<UserRow[]>('/api/admin/users').then(setUsers).catch(() => {})
    }
  }

  useEffect(() => {
    loadAll()
  }, [refreshKey, canManageUsers, isAuthenticated])

  const updateAction = async (key: string, status: 'accepted' | 'dismissed') => {
    await apiFetch(`/api/actions/${key}`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    })
    loadAll()
  }

  const runSampleBatch = async () => {
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiFetch<{ rows_added: number; summary: { total_revenue: number; total_orders: number }; duration_sec: number }>(
        '/api/pipeline/ingest-sample',
        {
          method: 'POST',
          body: JSON.stringify({
            count: sampleCount,
            unit_price: samplePrice,
            state: sampleState,
            review_score: 5,
            review_message: 'Entrega rápida e produto em perfeito estado!',
          }),
        },
      )
      setNotice(
        `Inserted ${res.rows_added} real orders → DB recalculated in ${res.duration_sec}s (New Revenue: R$${res.summary.total_revenue.toLocaleString()}, Orders: ${res.summary.total_orders.toLocaleString()}).`,
      )
      loadAll()
      onDataChanged()
    } catch (err) {
      setNotice(`Error: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const toggleUserActive = async (u: UserRow) => {
    await apiFetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: !u.is_active }),
    })
    loadAll()
  }

  // Deduplicate latest run per model_name for crisp cards
  const latestModels = Array.from(
    models.reduce((map, m) => {
      if (!map.has(m.model_name)) map.set(m.model_name, m)
      return map
    }, new Map<string, ModelRun>()).values(),
  )

  return (
    <div className="space-y-5">
      {/* Real-time Incoming Data Trigger */}
      <SectionCard
        title="Real-Time Incoming Order Batch (Live DB + ML Recalculation)"
        subtitle="Inserts real order rows into the database, rebuilds analytical marts, retrains/rescores ML models, and pushes a WebSocket event to all open tabs."
        variant="insight"
        right={<PhaseBadge label="Zero Fake Random Numbers" tone="live" />}
      >
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[11px] text-[#9aa1b8]">Orders to insert</label>
            <input
              type="number"
              min={1}
              max={50}
              value={sampleCount}
              onChange={(e) => setSampleCount(Number(e.target.value))}
              className="w-24 rounded-lg border border-white/[0.12] bg-[#0b0c13] px-3 py-2 text-[12.5px] text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[#9aa1b8]">Unit price (R$)</label>
            <input
              type="number"
              min={10}
              step={10}
              value={samplePrice}
              onChange={(e) => setSamplePrice(Number(e.target.value))}
              className="w-28 rounded-lg border border-white/[0.12] bg-[#0b0c13] px-3 py-2 text-[12.5px] text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[#9aa1b8]">State</label>
            <select
              value={sampleState}
              onChange={(e) => setSampleState(e.target.value)}
              className="rounded-lg border border-white/[0.12] bg-[#0b0c13] px-3 py-2 text-[12.5px] text-white"
            >
              {['SP', 'RJ', 'MG', 'RS', 'PR', 'SC', 'BA', 'PE', 'AL', 'CE'].map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
          <button
            onClick={runSampleBatch}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-[12.5px] font-medium text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            <PlusCircle className="h-4 w-4" />
            {busy ? 'Ingesting & Recalculating ML...' : 'Insert Orders & Recalculate'}
          </button>
        </div>
        {notice && (
          <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-200">
            {notice}
          </div>
        )}
      </SectionCard>

      {/* Model Registry */}
      <SectionCard
        title="Model Registry & Validation Metrics"
        subtitle="FR-14: Every prediction traces to a versioned run compared against its baseline"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {latestModels.map((m) => (
            <div key={m.run_id} className="rounded-xl border border-white/[0.08] bg-[#0d0f18] p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-white">{m.model_name}</div>
                  <div className="text-[11px] text-violet-300">{m.algorithm}</div>
                </div>
                <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-[#c7cde0]">
                  {m.version}
                </span>
              </div>
              <div className="mt-2.5 text-[11px] text-[#7c849e]">
                <div>Eval: {m.eval_window}</div>
                <div>Baseline: {m.baseline_name}</div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {Object.entries(m.metrics)
                  .filter(([, v]) => typeof v !== 'object')
                  .slice(0, 5)
                  .map(([k, v]) => (
                    <span
                      key={k}
                      className="tabular-nums rounded bg-white/[0.05] px-2 py-0.5 text-[10.5px] text-[#e2e6f5]"
                    >
                      {k}: <strong>{String(v)}</strong>
                    </span>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Suggested Actions (FR-13) + Pipeline History */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title="Suggested Business Actions (FR-13)"
          subtitle="Accept or dismiss recommendations; decisions persist in database"
          className="xl:col-span-6"
        >
          <div className="space-y-2.5">
            {actions.map((a) => (
              <div
                key={a.action_key}
                className="flex flex-col justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                      {a.category}
                    </span>
                    <span
                      className={`text-[10.5px] font-medium capitalize ${
                        a.status === 'accepted'
                          ? 'text-emerald-300'
                          : a.status === 'dismissed'
                            ? 'text-rose-300'
                            : 'text-amber-300'
                      }`}
                    >
                      {a.status}
                    </span>
                  </div>
                  <div className="mt-1 text-[12.5px] font-medium text-white">{a.title}</div>
                  <div className="text-[11px] text-[#7c849e]">{a.impact}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    onClick={() => updateAction(a.action_key, 'accepted')}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Accept
                  </button>
                  <button
                    onClick={() => updateAction(a.action_key, 'dismissed')}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>

        <SectionCard
          title="Pipeline Run History"
          subtitle="Recorded runs, status, row counts & duration"
          className="xl:col-span-6"
          right={<Play className="h-4 w-4 text-teal-400" />}
        >
          <div className="max-h-[300px] overflow-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="sticky top-0 bg-[#12141e]">
                <tr className="border-b border-white/[0.06] text-[10.5px] font-semibold text-[#6f7792] uppercase">
                  <th className="py-2 pr-3">Trigger</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">Rows</th>
                  <th className="py-2 pr-3 text-right">Time</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {pipelineRuns.map((r) => (
                  <tr key={r.run_id}>
                    <td className="py-2 pr-3 font-medium text-white">{r.trigger_type}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          r.status === 'success'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : r.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="tabular-nums py-2 pr-3 text-right text-[#c7cde0]">{r.rows_ingested}</td>
                    <td className="tabular-nums py-2 pr-3 text-right text-[#9aa1b8]">{r.duration_sec}s</td>
                    <td className="py-2 text-[11px] text-[#7c849e]">{r.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>

      {/* RBAC Users & Audit Log (Admin only when signed in) */}
      {canManageUsers && isAuthenticated && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <SectionCard
            title="User Accounts & Roles"
            subtitle="Bcrypt hashed passwords · 5 failed logins lock for 15 min"
            className="xl:col-span-6"
            right={<Shield className="h-4 w-4 text-violet-400" />}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[10.5px] font-semibold text-[#6f7792] uppercase">
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2 pr-3 text-white">{u.email}</td>
                      <td className="py-2 pr-3 text-violet-300">{u.role}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            u.is_active ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {u.is_active ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() => toggleUserActive(u)}
                          className="rounded border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[11px] text-[#c7cde0] hover:bg-white/[0.08]"
                        >
                          {u.is_active ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard
            title="Audit Log"
            subtitle="Recent logins, pipeline runs, user changes & action decisions"
            className="xl:col-span-6"
            right={<Activity className="h-4 w-4 text-sky-400" />}
          >
            <div className="max-h-[260px] overflow-auto space-y-1.5 text-[11.5px]">
              {audit.map((entry) => (
                <div key={entry.id} className="rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-violet-300">{entry.action}</span>
                    <span className="text-[10px] text-[#666e88]">{entry.created_at.slice(0, 19).replace('T', ' ')}</span>
                  </div>
                  <div className="text-[#c7cde0]">{entry.detail}</div>
                  <div className="text-[10px] text-[#6f7792]">{entry.user_email ?? 'system'}</div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  )
}
