import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

/* ---------- Toasts ---------- */
const ToastCtx = createContext(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const push = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random()
    setToasts(t => [...t, { id, message: String(message), type }])
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 5200)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`toast toast-${t.type}`} role={t.type === 'error' ? 'alert' : 'status'}>
            <span>{t.message}</span>
            <button aria-label="Dismiss" onClick={() => setToasts(x => x.filter(y => y.id !== t.id))}>×</button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

/* ---------- Formatting ---------- */
export const todayISO = () => new Date().toLocaleDateString('en-CA')
export const monthISO = () => todayISO().slice(0, 7)
export function fmtDate(v) {
  if (!v) return '—'
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v)
  return isNaN(d) ? String(v) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
export function fmtTime(v) {
  if (!v) return '—'
  if (/^\d{2}:\d{2}/.test(v) && v.length <= 8) {
    const [h, m] = v.split(':').map(Number)
    const d = new Date(); d.setHours(h, m, 0, 0)
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  }
  const d = new Date(v)
  return isNaN(d) ? String(v) : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}
export function fmtDateTime(v) {
  if (!v) return '—'
  const d = new Date(v)
  return isNaN(d) ? String(v) : `${fmtDate(v)}, ${fmtTime(v)}`
}
export function fmtHours(v) {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (isNaN(n)) return String(v)
  const h = Math.floor(n), m = Math.round((n - h) * 60)
  return m ? `${h}h ${m}m` : `${h}h`
}
export const titleCase = s => String(s ?? '—').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())

/* ---------- Primitives ---------- */
export function Badge({ value }) {
  if (value == null || value === '') return <span className="muted">—</span>
  const key = String(value).toLowerCase().replace(/\s+/g, '_')
  return <span className={`badge badge-${key}`}>{titleCase(value)}</span>
}
export function Spinner({ label = 'Loading…' }) {
  return <div className="state"><span className="spinner" aria-hidden="true" /><p>{label}</p></div>
}
export function Empty({ title = 'Nothing here yet', hint }) {
  return <div className="state"><p className="state-title">{title}</p>{hint && <p className="muted">{hint}</p>}</div>
}
export function ErrorBox({ error, onRetry }) {
  return (
    <div className="state state-error" role="alert">
      <p className="state-title">Something went wrong</p>
      <p>{error?.message || String(error)}</p>
      {onRetry && <button className="btn btn-ghost" onClick={onRetry}>Try again</button>}
    </div>
  )
}
export function Field({ label, children, hint, required }) {
  return (
    <label className="field">
      <span className="field-label">{label}{required && <span className="req"> *</span>}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}
export function Stat({ label, value, sub }) {
  return (
    <div className="card stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value ?? '—'}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  )
}
export function Modal({ title, onClose, children, wide }) {
  const ref = useRef(null)
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    ref.current?.querySelector('input,select,textarea,button')?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal${wide ? ' modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head"><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}>×</button></div>
        {children}
      </div>
    </div>
  )
}
export function Confirm({ title, message, confirmLabel = 'Confirm', danger, busy, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="confirm-msg">{message}</p>
      <div className="form-actions">
        <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      {children && <div className="page-head-actions">{children}</div>}
    </div>
  )
}

/** Async data hook: returns {data, loading, error, reload} */
export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null })
  const fnRef = useRef(fn); fnRef.current = fn
  const reload = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: null }))
    try {
      const data = await fnRef.current()
      setState({ data, loading: false, error: null })
      return data
    } catch (error) {
      setState({ data: null, loading: false, error })
    }
  }, [])
  useEffect(() => { reload() }, [...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload, setData: data => setState(s => ({ ...s, data })) }
}

/** Submit helper with busy state + toast of API detail verbatim. */
export function useSubmit() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (fn, successMsg) => {
    setBusy(true)
    try {
      const r = await fn()
      if (successMsg) toast(successMsg)
      return r
    } catch (e) {
      toast(e.message, 'error')
      throw e
    } finally { setBusy(false) }
  }, [toast])
  return { busy, run, toast }
}
