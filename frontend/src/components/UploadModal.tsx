import React, { useState } from 'react'
import { X, UploadCloud, CheckCircle2, AlertCircle } from 'lucide-react'
import { apiFetch } from '../services/api'

interface UploadModalProps {
  open: boolean
  onClose: () => void
  onUploaded: (msg: string) => void
}

export const UploadModal: React.FC<UploadModalProps> = ({ open, onClose, onUploaded }) => {
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  if (!open) return null

  const handleUpload = async () => {
    if (!file) return
    setUploading(true)
    setStatus(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await apiFetch<{
        rows_added: number
        duration_sec: number
        summary: { total_revenue: number; total_orders: number }
      }>('/api/pipeline/upload', {
        method: 'POST',
        body: form,
      })
      const msg = `Ingested ${res.rows_added} orders & recalculated ML in ${res.duration_sec}s (Revenue: R$${res.summary.total_revenue.toLocaleString()})`
      setStatus({ ok: true, text: msg })
      onUploaded(msg)
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message })
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="card-surface w-full max-w-lg p-6">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-[16px] font-semibold text-white">Real-Time CSV Batch Upload</h3>
            <p className="mt-0.5 text-[12px] text-[#7c849e]">
              Upload orders CSV to update the database, refresh marts, recalculate ML predictions,
              and push updates live over WebSocket.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-[#7c849e] hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-violet-500/40 bg-violet-500/[0.04] px-6 py-8 text-center transition hover:border-violet-400/60 hover:bg-violet-500/[0.08]">
          <UploadCloud className="h-8 w-8 text-violet-400" />
          <div className="mt-2.5 text-[13px] font-medium text-white">
            {file ? file.name : 'Choose a CSV batch file'}
          </div>
          <div className="mt-1 text-[11px] text-[#7c849e]">
            Columns: state, price (optional: order_id, freight_value, purchased_at, review_score, review_message)
          </div>
          <input
            type="file"
            accept=".csv"
            className="hidden"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              setStatus(null)
            }}
          />
        </label>

        {status && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${
              status.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {status.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{status.text}</span>
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-4 py-2 text-[12px] font-medium text-[#c7cde0] hover:bg-white/[0.08]"
          >
            Close
          </button>
          <button
            disabled={!file || uploading}
            onClick={handleUpload}
            className="rounded-lg bg-violet-600 px-4 py-2 text-[12px] font-medium text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? 'Ingesting & Recalculating...' : 'Upload & Recalculate'}
          </button>
        </div>
      </div>
    </div>
  )
}
