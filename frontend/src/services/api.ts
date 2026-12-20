const TOKEN_KEY = 'olist_auth_token'

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // ignore storage errors
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken()
  const headers = new Headers(init.headers ?? {})
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (!(init.body instanceof FormData) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(path, { ...init, headers })
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const err = await res.json()
      detail = err.detail ?? detail
    } catch {
      // ignore
    }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

export function connectEventsSocket(onEvent: (evt: Record<string, unknown>) => void): () => void {
  let ws: WebSocket | null = null
  let closed = false
  let timer: number | undefined

  const connect = () => {
    if (closed) return
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    // Route through same origin (Vite proxies /ws or direct localhost:8000 fallback)
    const url = `${proto}//${window.location.host}/ws/events`
    try {
      ws = new WebSocket(url)
      ws.onmessage = (msg) => {
        try {
          onEvent(JSON.parse(msg.data))
        } catch {
          // ignore malformed messages
        }
      }
      ws.onclose = () => {
        if (!closed) {
          timer = window.setTimeout(connect, 4000)
        }
      }
      ws.onerror = () => {
        ws?.close()
      }
    } catch {
      timer = window.setTimeout(connect, 5000)
    }
  }

  connect()
  return () => {
    closed = true
    if (timer) window.clearTimeout(timer)
    ws?.close()
  }
}
