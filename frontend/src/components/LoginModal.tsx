import React, { useEffect, useState } from 'react'
import { X, Lock, ShieldCheck } from 'lucide-react'
import { apiFetch, setStoredToken } from '../services/api'
import type { RoleId } from '../types/data'

interface AuthUser {
  id: number
  email: string
  full_name: string
  role: RoleId
  permissions: string[]
}

interface DemoAccount {
  email: string
  password: string
  role: string
  name: string
}

export const LoginModal: React.FC<{
  open: boolean
  onClose: () => void
  onLoggedIn: (user: AuthUser) => void
}> = ({ open, onClose, onLoggedIn }) => {
  const [email, setEmail] = useState('admin@olist.local')
  const [password, setPassword] = useState('Admin@123!')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [demos, setDemos] = useState<DemoAccount[]>([])

  useEffect(() => {
    if (open) {
      apiFetch<DemoAccount[]>('/api/auth/demo-accounts').then(setDemos).catch(() => {})
    }
  }, [open])

  if (!open) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const res = await apiFetch<{ access_token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      setStoredToken(res.access_token)
      onLoggedIn(res.user)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="card-surface w-full max-w-md p-6">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-600/25 text-violet-300">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-white">Sign in to Olist IQ</h3>
              <p className="text-[11.5px] text-[#7c849e]">bcrypt auth · 5-fail lockout · RBAC enforced</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-[#7c849e] hover:bg-white/[0.06] hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={submit} className="mt-5 space-y-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#9aa1b8]">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0c13] px-3 py-2 text-[13px] text-white outline-none focus:border-violet-500"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#9aa1b8]">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0c13] px-3 py-2 text-[13px] text-white outline-none focus:border-violet-500"
              required
            />
          </div>
          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-violet-600 py-2.5 text-[13px] font-medium text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        {demos.length > 0 && (
          <div className="mt-5 border-t border-white/[0.06] pt-4">
            <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-semibold text-[#7c849e] uppercase">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> Quick Demo Accounts
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {demos.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  onClick={() => {
                    setEmail(d.email)
                    setPassword(d.password)
                    setError(null)
                  }}
                  className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-1.5 text-left text-[11.5px] transition hover:border-violet-400/40"
                >
                  <span className="text-white">{d.name}</span>
                  <span className="text-violet-300">{d.role}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
