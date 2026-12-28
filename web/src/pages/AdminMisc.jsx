import { useEffect, useState } from 'react'
import { api, asList, qs } from '../api.js'
import {
  Badge, Confirm, Empty, ErrorBox, Field, PageHead, Spinner,
  fmtDate, fmtDateTime, titleCase, todayISO, useAsync, useSubmit,
} from '../components/ui.jsx'
import { BranchSelect, useBranches } from './shared.jsx'

/* ---------------- Holidays ---------------- */
export function Holidays() {
  const branches = useBranches(true)
  const { data, loading, error, reload } = useAsync(() => api('/holidays').then(d => asList(d)))
  const [form, setForm] = useState({ name: '', date: todayISO(), branch_id: '' })
  const [confirm, setConfirm] = useState(null)
  const { busy, run } = useSubmit()
  const branchName = id => (branches.data || []).find(b => b.id === id)?.name
  const rows = [...(data || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)))

  const add = async e => {
    e.preventDefault()
    try {
      await run(() => api('/holidays', {
        method: 'POST',
        body: { name: form.name.trim(), date: form.date, branch_id: form.branch_id || null },
      }), 'Holiday added.')
      setForm({ name: '', date: todayISO(), branch_id: '' })
      reload()
    } catch { /* toast shown */ }
  }
  const remove = async h => {
    try {
      await run(() => api(`/holidays/${h.id}`, { method: 'DELETE' }), 'Holiday deleted.')
      setConfirm(null); reload()
    } catch { /* toast shown */ }
  }

  return (
    <>
      <PageHead title="Holidays" sub="Days when attendance is not expected" />
      <div className="card">
        <div className="card-head"><h2>Add holiday</h2></div>
        <form onSubmit={add}>
          <div className="form-grid">
            <Field label="Holiday name" required><input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required placeholder="e.g. Eid al-Fitr" /></Field>
            <Field label="Date" required><input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} required /></Field>
            <Field label="Applies to">
              <select value={form.branch_id} onChange={e => setForm(f => ({ ...f, branch_id: e.target.value }))}>
                <option value="">All branches</option>
                {(branches.data || []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="form-actions"><button className="btn btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add holiday'}</button></div>
        </form>
      </div>
      <div className="section">
        {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
          : !rows.length ? <div className="card"><Empty title="No holidays scheduled" /></div>
          : (
            <div className="table-wrap"><table>
              <thead><tr><th>Date</th><th>Holiday</th><th>Applies to</th><th>Actions</th></tr></thead>
              <tbody>
                {rows.map(h => (
                  <tr key={h.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(h.date)}</td>
                    <td className="cell-main">{h.name}</td>
                    <td>{h.branch_id ? (h.branch_name || branchName(h.branch_id) || 'Branch') : <Badge value="all_branches" />}</td>
                    <td><button className="btn btn-danger btn-sm" onClick={() => setConfirm(h)}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
      </div>
      {confirm && (
        <Confirm title="Delete holiday?" danger confirmLabel="Delete" busy={busy}
          message={`"${confirm.name}" on ${fmtDate(confirm.date)} will be removed.`}
          onClose={() => setConfirm(null)} onConfirm={() => remove(confirm)} />
      )}
    </>
  )
}

/* ---------------- Announcements ---------------- */
export function Announcements() {
  const branches = useBranches(true)
  const [form, setForm] = useState({ title: '', body: '', branch_id: '' })
  const { busy, run } = useSubmit()
  const submit = async e => {
    e.preventDefault()
    try {
      await run(() => api('/notifications/announcement', {
        method: 'POST',
        body: { title: form.title.trim(), body: form.body.trim(), ...(form.branch_id ? { branch_id: form.branch_id } : {}) },
      }), form.branch_id ? 'Announcement sent to that branch.' : 'Announcement sent to all teachers.')
      setForm({ title: '', body: '', branch_id: '' })
    } catch { /* toast shown */ }
  }
  return (
    <>
      <PageHead title="Announcements" sub="Send an in-app notification to teachers" />
      <div className="card" style={{ maxWidth: 720 }}>
        <form className="form-stack" onSubmit={submit}>
          <Field label="Title" required><input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} required placeholder="e.g. Staff meeting on Friday" /></Field>
          <Field label="Message" required>
            <textarea value={form.body} onChange={e => setForm(f => ({ ...f, body: e.target.value }))} required placeholder="Write your announcement…" />
          </Field>
          <Field label="Audience">
            <select value={form.branch_id} onChange={e => setForm(f => ({ ...f, branch_id: e.target.value }))}>
              <option value="">All teachers (every branch)</option>
              {(branches.data || []).map(b => <option key={b.id} value={b.id}>{b.name} only</option>)}
            </select>
          </Field>
          <div className="form-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send announcement'}</button>
          </div>
        </form>
      </div>
    </>
  )
}

/* ---------------- Settings ---------------- */
export function Settings() {
  const { data, loading, error, reload } = useAsync(() => api('/organization'))
  const [form, setForm] = useState(null)
  const { busy, run } = useSubmit()
  useEffect(() => {
    if (data) setForm({
      name: data.name || '', email: data.email || '', phone: data.phone || '',
      address: data.address || '', timezone: data.timezone || 'Asia/Karachi',
    })
  }, [data])
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))
  const submit = async e => {
    e.preventDefault()
    try {
      await run(() => api('/organization', {
        method: 'PATCH',
        body: { name: form.name.trim(), email: form.email.trim() || null, phone: form.phone.trim() || null, address: form.address.trim() || null, timezone: form.timezone },
      }), 'School settings saved.')
      reload()
    } catch { /* toast shown */ }
  }
  const zones = ['Asia/Karachi', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Riyadh', 'Europe/London', 'UTC']
  return (
    <>
      <PageHead title="Settings" sub="Your school profile" />
      {loading || !form ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} /> : (
        <div className="card" style={{ maxWidth: 760 }}>
          <div className="alert alert-info" style={{ marginBottom: 18 }}>
            Organization ID: <strong>{data.code}</strong> — teachers use this code with their email to sign in.
          </div>
          <form onSubmit={submit}>
            <div className="form-grid">
              <Field label="School name" required><input value={form.name} onChange={set('name')} required /></Field>
              <Field label="Email"><input type="email" value={form.email} onChange={set('email')} /></Field>
              <Field label="Phone"><input value={form.phone} onChange={set('phone')} /></Field>
              <Field label="Timezone">
                <select value={form.timezone} onChange={set('timezone')}>
                  {[...new Set([form.timezone, ...zones])].map(z => <option key={z} value={z}>{z}</option>)}
                </select>
              </Field>
              <Field label="Address"><input value={form.address} onChange={set('address')} placeholder="Street, city" /></Field>
            </div>
            <div className="form-actions">
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
            </div>
          </form>
          <dl className="kv" style={{ marginTop: 10 }}>
            <div><dt>Status</dt><dd><Badge value={data.is_active === false ? 'inactive' : 'active'} /></dd></div>
            <div><dt>Registered</dt><dd>{fmtDate(data.created_at)}</dd></div>
          </dl>
        </div>
      )}
    </>
  )
}

/* ---------------- Audit Logs ---------------- */
export function AuditLogs() {
  const [action, setAction] = useState('')
  const [applied, setApplied] = useState('')
  const { data, loading, error, reload } = useAsync(
    () => api(`/audit-logs${qs({ action: applied, limit: 200 })}`).then(d => asList(d)), [applied])
  const rows = data || []
  const detail = l => {
    const v = l.details ?? l.detail ?? l.description ?? l.metadata
    if (v == null) return '—'
    return typeof v === 'object' ? JSON.stringify(v) : String(v)
  }
  return (
    <>
      <PageHead title="Audit Logs" sub="Who did what, and when" />
      <form className="filters" onSubmit={e => { e.preventDefault(); setApplied(action.trim()) }}>
        <div className="field grow">
          <span className="field-label">Filter by action</span>
          <input value={action} onChange={e => setAction(e.target.value)} placeholder="e.g. qr.generate, teacher.create, leave.review" />
        </div>
        <button className="btn btn-ghost">Apply</button>
        {applied && <button type="button" className="btn btn-ghost" onClick={() => { setAction(''); setApplied('') }}>Clear</button>}
      </form>
      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
        : !rows.length ? <div className="card"><Empty title="No audit entries" hint={applied ? 'No entries match that action filter.' : undefined} /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Time</th><th>Action</th><th>Performed by</th><th>Entity</th><th>Details</th></tr></thead>
            <tbody>
              {rows.map(l => (
                <tr key={l.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(l.created_at)}</td>
                  <td><Badge value={l.action} /></td>
                  <td>{l.actor_name || l.user_name || l.performed_by_name || l.actor_email || '—'}
                    {(l.actor_role || l.user_role) && <div className="cell-sub">{titleCase(l.actor_role || l.user_role)}</div>}</td>
                  <td>{l.entity_type ? `${titleCase(l.entity_type)}${l.entity_id ? ` · ${String(l.entity_id).slice(0, 8)}…` : ''}` : '—'}</td>
                  <td className="small" style={{ maxWidth: 340, wordBreak: 'break-word' }}>{detail(l)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
    </>
  )
}
