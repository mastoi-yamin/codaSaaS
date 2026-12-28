const BASE = (import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/, '')

export const tokens = {
  get access() { return localStorage.getItem('access_token') },
  get refresh() { return localStorage.getItem('refresh_token') },
  set(access, refresh) {
    if (access) localStorage.setItem('access_token', access)
    if (refresh) localStorage.setItem('refresh_token', refresh)
  },
  clear() {
    localStorage.removeItem('access_token')
    localStorage.removeItem('refresh_token')
    localStorage.removeItem('user')
  },
}

let refreshing = null

async function parseError(res) {
  let detail = `Request failed (${res.status})`
  try {
    const data = await res.json()
    if (typeof data?.detail === 'string') detail = data.detail
    else if (Array.isArray(data?.detail)) detail = data.detail.map(d => d.msg || JSON.stringify(d)).join('; ')
    else if (data?.detail) detail = JSON.stringify(data.detail)
    else if (data?.message) detail = data.message
  } catch { /* keep default */ }
  const err = new Error(detail)
  err.status = res.status
  return err
}

async function doRefresh() {
  if (!tokens.refresh) throw new Error('Session expired. Please sign in again.')
  if (!refreshing) {
    refreshing = fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: tokens.refresh }),
    }).then(async res => {
      if (!res.ok) throw await parseError(res)
      const data = await res.json()
      tokens.set(data.access_token, data.refresh_token)
      if (data.user) localStorage.setItem('user', JSON.stringify(data.user))
      return data
    }).finally(() => { refreshing = null })
  }
  return refreshing
}

async function rawFetch(path, options = {}, retry = true) {
  const headers = { ...(options.headers || {}) }
  if (tokens.access && !options.noAuth) headers.Authorization = `Bearer ${tokens.access}`
  let body = options.body
  if (body != null && !(body instanceof FormData) && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(`${BASE}${path}`, { ...options, headers, body })
  } catch {
    throw new Error(`Cannot reach the server at ${BASE}. Check that the backend is running.`)
  }
  if (res.status === 401 && retry && !options.noAuth && tokens.refresh && !path.startsWith('/auth/refresh')) {
    try {
      await doRefresh()
      return rawFetch(path, options, false)
    } catch {
      tokens.clear()
      if (window.location.pathname !== '/login') window.location.assign('/login')
      throw new Error('Session expired. Please sign in again.')
    }
  }
  return res
}

export async function api(path, options = {}) {
  const res = await rawFetch(path, options)
  if (!res.ok) throw await parseError(res)
  if (res.status === 204) return null
  const text = await res.text()
  if (!text) return null
  try { return JSON.parse(text) } catch { return text }
}

export async function apiDownload(path, fallbackName) {
  const res = await rawFetch(path)
  if (!res.ok) throw await parseError(res)
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const match = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
  const name = match ? decodeURIComponent(match[1]) : fallbackName
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return name
}

export function qs(params) {
  const p = new URLSearchParams()
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== '' && v != null && v !== false) p.set(k, v)
  })
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Normalize list-ish API responses to an array. */
export function asList(data, keys = ['items', 'results', 'records', 'data', 'rows', 'attendance', 'notifications', 'branches', 'teachers', 'corrections', 'logs', 'holidays', 'leave']) {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object') return []
  for (const k of keys) if (Array.isArray(data[k])) return data[k]
  return []
}
