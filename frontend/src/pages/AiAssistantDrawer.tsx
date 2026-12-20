import React, { useState } from 'react'
import { X, Sparkles, Send } from 'lucide-react'
import { apiFetch } from '../services/api'

interface Message {
  role: 'user' | 'assistant'
  text: string
  source?: string
}

const SUGGESTIONS = [
  'What is our total revenue and peak month?',
  'Which states have the highest late delivery rate?',
  'Summarize churn risk and 180-day CLV tiers',
  'What are the top negative customer complaints?',
  'What does the 4-week sales forecast predict?',
]

export const AiAssistantDrawer: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      text: 'Ask me anything about the live Olist database — revenue, categories, late deliveries, churn risk, forecasts, or complaint themes. Every figure comes straight from SQL & ML tables.',
      source: 'Grounded AI Copilot',
    },
  ])

  if (!open) return null

  const ask = async (question: string) => {
    const q = question.trim()
    if (!q) return
    setMessages((prev) => [...prev, { role: 'user', text: q }])
    setInput('')
    setLoading(true)
    try {
      const res = await apiFetch<{ answer: string; source: string }>('/api/ai/ask', {
        method: 'POST',
        body: JSON.stringify({ question: q }),
      })
      setMessages((prev) => [...prev, { role: 'assistant', text: res.answer, source: res.source }])
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: `Could not reach backend API: ${(err as Error).message}` },
      ])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-white/[0.1] bg-[#0c0e17] shadow-2xl">
      <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600">
            <Sparkles className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="text-[14px] font-semibold text-white">AI Intelligence Copilot</div>
            <div className="text-[11px] text-[#7c849e]">Grounded in live SQL &amp; ML outputs</div>
          </div>
        </div>
        <button
          onClick={onClose}
          className="rounded-lg p-1.5 text-[#7c849e] hover:bg-white/[0.06] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.map((m, i) => (
          <div
            key={i}
            className={`rounded-xl px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-line ${
              m.role === 'user'
                ? 'ml-8 bg-violet-600/25 text-white border border-violet-500/30'
                : 'mr-4 bg-white/[0.04] text-[#dce0f0] border border-white/[0.07]'
            }`}
          >
            {m.text.replace(/\*\*/g, '')}
            {m.source && (
              <div className="mt-1.5 text-[10px] text-[#6f7792]">Source: {m.source}</div>
            )}
          </div>
        ))}
        {loading && (
          <div className="mr-4 rounded-xl border border-white/[0.06] bg-white/[0.03] px-3.5 py-2.5 text-[12px] text-[#7c849e]">
            Querying database...
          </div>
        )}
      </div>

      <div className="border-t border-white/[0.08] p-4">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {SUGGESTIONS.slice(0, 3).map((s) => (
            <button
              key={s}
              onClick={() => ask(s)}
              className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[10.5px] text-[#9aa1b8] transition hover:border-violet-400/40 hover:text-white"
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ask(input)}
            placeholder="Ask about revenue, churn, delays..."
            className="flex-1 rounded-lg border border-white/[0.1] bg-[#12141e] px-3 py-2 text-[12.5px] text-white outline-none focus:border-violet-500"
          />
          <button
            onClick={() => ask(input)}
            className="flex items-center justify-center rounded-lg bg-violet-600 px-3.5 py-2 text-white hover:bg-violet-500"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )
}
