import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, asList, qs } from '../api.js'
import { useAuth } from '../auth.jsx'
import {
  Badge, Empty, ErrorBox, Field, PageHead, Spinner, Stat,
  fmtDate, fmtHours, fmtTime, monthISO, titleCase, todayISO, useAsync, useSubmit,
} from '../components/ui.jsx'
import { AttendanceTable, LeaveTable } from './shared.jsx'

/* ---------------- Dashboard ---------------- */
export function TeacherDashboard() {
  const { user } = useAuth()
  const today = useAsync(() => api('/attendance/me/today'))
  const summary = useAsync(() => api(`/attendance/me/summary${qs({ month: monthISO() })}`))
  const t = today.data || {}
  const s = summary.data || {}
  const sessions = t.sessions || []
  const statusLabel = t.status ? titleCase(t.status)
    : t.check_in && !t.check_out ? 'Checked in'
    : t.check_in ? 'Checked out' : 'Not checked in yet'

  return (
    <>
      <PageHead title={`Hello, ${user?.full_name?.split(' ')[0] || ''}`}
        sub={`${fmtDate(todayISO())}${user?.branch_name ? ` · ${user.branch_name}` : ''}`}>
        <Link className="btn btn-primary" to="/teacher/scan">Scan QR</Link>
      </PageHead>

      {today.loading ? <Spinner /> : today.error ? <ErrorBox error={today.error} onRetry={today.reload} /> : (
        <div className="card">
          <div className="card-head"><h2>Today</h2><Badge value={t.status || (t.check_in ? 'present' : 'absent')} /></div>
          <div className="grid grid-stats" style={{ marginBottom: 0 }}>
            <Stat label="Status" value={statusLabel} />
            <Stat label="Check-in" value={fmtTime(t.check_in)} />
            <Stat label="Check-out" value={fmtTime(t.check_out)} sub={t.check_in && !t.check_out ? 'Still on campus' : undefined} />
            <Stat label="Working hours" value={fmtHours(t.working_hours)} />
          </div>
          {sessions.length > 1 && (
            <div className="section">
              <h3 style={{ marginBottom: 10 }}>Sessions today</h3>
              <AttendanceTable rows={sessions} showTeacher={false} />
            </div>
          )}
          {!t.check_in && (
            <p className="muted" style={{ marginTop: 14 }}>
              You have not checked in yet. Scan the check-in QR at your branch
              {user?.schedule ? ` — reporting time is ${fmtTime(user.schedule.reporting_time)}` : ''}.
            </p>
          )}
        </div>
      )}

      <div className="section">
        <div className="card-head"><h2>This month</h2><Link to="/teacher/attendance">View details</Link></div>
        {summary.loading ? <Spinner /> : summary.error ? <ErrorBox error={summary.error} onRetry={summary.reload} /> : (
          <div className="grid grid-stats">
            <Stat label="Present days" value={s.present_days} sub={s.working_days != null ? `of ${s.working_days} working days` : undefined} />
            <Stat label="Absent days" value={s.absent_days} />
            <Stat label="Late days" value={s.late_days} />
            <Stat label="Early departures" value={s.early_departures} />
            <Stat label="Missing check-outs" value={s.missing_checkouts} />
            <Stat label="Total hours" value={fmtHours(s.total_working_hours)} />
            <Stat label="Attendance" value={s.attendance_percentage != null ? `${Number(s.attendance_percentage).toFixed(1)}%` : '—'} />
          </div>
        )}
      </div>
    </>
  )
}

/* ---------------- My Attendance ---------------- */
export function MyAttendance() {
  const [month, setMonth] = useState(monthISO())
  const [view, setView] = useState('calendar')
  const { data, loading, error, reload } = useAsync(
    () => api(`/attendance/me${qs({ month })}`).then(d => asList(d)), [month])
  const summary = useAsync(() => api(`/attendance/me/summary${qs({ month })}`), [month])
  const rows = useMemo(() => [...(data || [])].sort((a, b) => String(a.date).localeCompare(String(b.date))), [data])
  const lateRows = rows.filter(r => r.is_late || r.status === 'late')
  const s = summary.data || {}

  const byDate = useMemo(() => {
    const map = {}
    rows.forEach(r => { (map[String(r.date).slice(0, 10)] ||= []).push(r) })
    return map
  }, [rows])
  const [y, m] = month.split('-').map(Number)
  const daysInMonth = new Date(y, m, 0).getDate()
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7 // Mon=0

  return (
    <>
      <PageHead title="My Attendance" sub="Your check-ins, check-outs and late records" />
      <div className="filters">
        <Field label="Month"><input type="month" value={month} max={monthISO()} onChange={e => setMonth(e.target.value)} /></Field>
        <div className="tabs" style={{ marginBottom: 0 }}>
          {[['calendar', 'Calendar'], ['table', 'Table'], ['late', `Late (${lateRows.length})`]].map(([k, l]) => (
            <button key={k} className={`tab${view === k ? ' active' : ''}`} onClick={() => setView(k)}>{l}</button>
          ))}
        </div>
      </div>

      {!summary.loading && !summary.error && (
        <div className="grid grid-stats">
          <Stat label="Present" value={s.present_days} />
          <Stat label="Absent" value={s.absent_days} />
          <Stat label="Late" value={s.late_days} />
          <Stat label="Total hours" value={fmtHours(s.total_working_hours)} />
          <Stat label="Attendance" value={s.attendance_percentage != null ? `${Number(s.attendance_percentage).toFixed(1)}%` : '—'} />
        </div>
      )}

      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
        : view === 'table' ? <AttendanceTable rows={rows} showTeacher={false} />
        : view === 'late' ? (
          lateRows.length ? <AttendanceTable rows={lateRows} showTeacher={false} />
            : <div className="card"><Empty title="No late arrivals this month" hint="Well done — keep it up." /></div>
        ) : (
          <div className="card">
            <div className="cal-grid">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="cal-head">{d}</div>)}
              {Array.from({ length: firstDow }).map((_, i) => <div key={`e${i}`} className="cal-day empty-cell" />)}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const day = i + 1
                const iso = `${month}-${String(day).padStart(2, '0')}`
                const recs = byDate[iso] || []
                const rec = recs[0]
                const status = rec ? (rec.is_late || rec.status === 'late' ? 'late' : rec.status) : null
                return (
                  <div key={iso} className={`cal-day${status ? ` is-${status}` : ''}${iso === todayISO() ? ' today' : ''}`}
                    title={rec ? `${titleCase(rec.status)} · in ${fmtTime(rec.check_in)} · out ${fmtTime(rec.check_out)}` : ''}>
                    <span className="cal-num">{day}</span>
                    {rec && <span>{fmtTime(rec.check_in)}{rec.check_out ? ` – ${fmtTime(rec.check_out)}` : ''}</span>}
                    {rec && <span className="muted">{titleCase(status)}{recs.length > 1 ? ` · ${recs.length} sessions` : ''}</span>}
                  </div>
                )
              })}
            </div>
            <div className="legend">
              <span><i style={{ background: 'var(--green-bg)' }} /> Present</span>
              <span><i style={{ background: 'var(--amber-bg)' }} /> Late</span>
              <span><i style={{ background: 'var(--red-bg)' }} /> Absent</span>
              <span><i style={{ background: 'var(--surface-2)' }} /> On leave / half day</span>
            </div>
          </div>
        )}
    </>
  )
}

/* ---------------- Scan (web fallback) ---------------- */
export function ScanPage() {
  const [token, setToken] = useState('')
  const [coords, setCoords] = useState(null)
  const [locError, setLocError] = useState(null)
  const [locating, setLocating] = useState(false)
  const [result, setResult] = useState(null)
  const { busy, run } = useSubmit()

  const locate = () => new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Geolocation is not supported by this browser.')); return }
    setLocating(true); setLocError(null)
    navigator.geolocation.getCurrentPosition(
      pos => {
        const c = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy_m: pos.coords.accuracy }
        setCoords(c); setLocating(false); resolve(c)
      },
      err => {
        const msg = err.code === 1
          ? 'Location permission denied. Allow location access so we can verify you are at school.'
          : 'Could not get your location. Please try again.'
        setLocError(msg); setLocating(false); reject(new Error(msg))
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
  })

  const submit = async e => {
    e.preventDefault(); setResult(null)
    try {
      const c = coords || await locate()
      const data = await run(() => api('/attendance/scan', {
        method: 'POST',
        body: {
          qr_token: token.trim(),
          latitude: c.latitude, longitude: c.longitude, accuracy_m: c.accuracy_m,
          client_event_id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          device_id: 'web',
        },
      }))
      setResult(data)
      setToken('')
    } catch { /* toast shows API detail verbatim */ }
  }

  return (
    <>
      <PageHead title="Scan QR" sub="Mark your attendance" />
      <div className="card" style={{ maxWidth: 640 }}>
        <div className="alert alert-info" style={{ marginBottom: 18 }}>
          The Android app is the primary way to scan branch QR codes. This web fallback works too:
          paste the QR token (or type it from the poster) and allow location access — you must be
          inside your branch geofence.
        </div>
        {result && (
          <div className="alert alert-success" role="status" style={{ marginBottom: 18 }}>
            <strong>{result.message || 'Attendance marked successfully.'}</strong>
            {result.action && <> — {titleCase(result.action)}</>}
            {result.attendance && (
              <div>
                {fmtDate(result.attendance.date)} · in {fmtTime(result.attendance.check_in)}
                {result.attendance.check_out ? ` · out ${fmtTime(result.attendance.check_out)}` : ''}
                {' '}· <Badge value={result.attendance.status} />
              </div>
            )}
            <div style={{ marginTop: 8 }}><Link to="/teacher">Go to dashboard</Link></div>
          </div>
        )}
        <form className="form-stack" onSubmit={submit}>
          <Field label="QR token" required hint="Starts with qr_ — copy it exactly">
            <textarea value={token} onChange={e => setToken(e.target.value)} required placeholder="qr_…" style={{ minHeight: 64 }} />
          </Field>
          <div className="field">
            <span className="field-label">Your location</span>
            {coords ? (
              <p className="muted" style={{ margin: 0 }}>
                {coords.latitude.toFixed(6)}, {coords.longitude.toFixed(6)} (±{Math.round(coords.accuracy_m)} m)
              </p>
            ) : <p className="muted" style={{ margin: 0 }}>Not captured yet — it will be requested when you submit.</p>}
            {locError && <p className="alert alert-error" role="alert">{locError}</p>}
            <div><button type="button" className="btn btn-ghost btn-sm" disabled={locating} onClick={() => locate().catch(() => {})}>
              {locating ? 'Locating…' : coords ? 'Refresh location' : 'Get my location'}
            </button></div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" disabled={busy || locating}>{busy ? 'Submitting…' : 'Mark attendance'}</button>
          </div>
        </form>
      </div>
    </>
  )
}

/* ---------------- Leave (teacher) ---------------- */
export function TeacherLeave() {
  const [form, setForm] = useState({ leave_type: 'sick', start_date: todayISO(), end_date: todayISO(), reason: '' })
  const [file, setFile] = useState(null)
  const { data, loading, error, reload } = useAsync(() => api('/leave/me').then(d => asList(d)))
  const { busy, run } = useSubmit()
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))

  const submit = async e => {
    e.preventDefault()
    if (form.end_date < form.start_date) return
    const fd = new FormData()
    fd.append('leave_type', form.leave_type)
    fd.append('start_date', form.start_date)
    fd.append('end_date', form.end_date)
    fd.append('reason', form.reason.trim())
    if (file) fd.append('document', file)
    try {
      await run(() => api('/leave', { method: 'POST', body: fd }), 'Leave application submitted.')
      setForm({ leave_type: 'sick', start_date: todayISO(), end_date: todayISO(), reason: '' })
      setFile(null)
      e.target.reset()
      reload()
    } catch { /* toast shown */ }
  }

  return (
    <>
      <PageHead title="Leave" sub="Apply for leave and track your applications" />
      <div className="card" style={{ maxWidth: 760 }}>
        <div className="card-head"><h2>Apply for leave</h2></div>
        <form onSubmit={submit}>
          <div className="form-grid">
            <Field label="Leave type" required>
              <select value={form.leave_type} onChange={set('leave_type')}>
                {['sick', 'casual', 'annual', 'emergency', 'maternity', 'unpaid', 'other'].map(t => (
                  <option key={t} value={t}>{titleCase(t)}</option>
                ))}
              </select>
            </Field>
            <Field label="Start date" required><input type="date" value={form.start_date} onChange={set('start_date')} required /></Field>
            <Field label="End date" required><input type="date" value={form.end_date} min={form.start_date} onChange={set('end_date')} required /></Field>
            <Field label="Supporting document (optional)" hint="PDF, PNG or JPG, up to 5 MB">
              <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e => setFile(e.target.files?.[0] || null)} />
            </Field>
          </div>
          <div style={{ marginTop: 15 }}>
            <Field label="Reason" required>
              <textarea value={form.reason} onChange={set('reason')} required placeholder="Briefly explain why you need leave…" />
            </Field>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</button>
          </div>
        </form>
      </div>

      <div className="section">
        <div className="card-head"><h2>My applications</h2></div>
        {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
          : <LeaveTable rows={data} showTeacher={false} />}
      </div>
    </>
  )
}

/* ---------------- Profile ---------------- */
export function Profile() {
  const { user, refreshUser } = useAuth()
  const [form, setForm] = useState({ current_password: '', new_password: '', confirm: '' })
  const [error, setError] = useState(null)
  const { busy, run } = useSubmit()
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))

  const submit = async e => {
    e.preventDefault(); setError(null)
    if (form.new_password !== form.confirm) { setError('New passwords do not match.'); return }
    try {
      await run(() => api('/auth/change-password', {
        method: 'POST',
        body: { current_password: form.current_password, new_password: form.new_password },
      }), 'Password changed.')
      setForm({ current_password: '', new_password: '', confirm: '' })
      refreshUser().catch(() => {})
    } catch { /* toast shown */ }
  }

  return (
    <>
      <PageHead title="Profile" sub="Your account and branch assignment" />
      <div className="grid grid-2">
        <div className="card">
          <div className="card-head"><h2>Details</h2><Badge value={user?.is_active === false ? 'inactive' : 'active'} /></div>
          <dl className="kv">
            <div><dt>Full name</dt><dd>{user?.full_name || '—'}</dd></div>
            <div><dt>Email</dt><dd>{user?.email || '—'}</dd></div>
            <div><dt>Phone</dt><dd>{user?.phone || '—'}</dd></div>
            <div><dt>Role</dt><dd>{titleCase(user?.role)}</dd></div>
            <div><dt>School</dt><dd>{user?.organization_name} ({user?.organization_code})</dd></div>
            <div><dt>Assigned branch</dt><dd>{user?.branch_name || 'Unassigned'}</dd></div>
            <div><dt>Reporting time</dt><dd>{fmtTime(user?.schedule?.reporting_time)}</dd></div>
            <div><dt>Closing time</dt><dd>{fmtTime(user?.schedule?.closing_time)}</dd></div>
            <div><dt>Member since</dt><dd>{fmtDate(user?.created_at)}</dd></div>
          </dl>
        </div>
        <div className="card">
          <div className="card-head"><h2>Change password</h2></div>
          {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
          <form className="form-stack" onSubmit={submit}>
            <Field label="Current password" required>
              <input type="password" value={form.current_password} onChange={set('current_password')} required autoComplete="current-password" />
            </Field>
            <Field label="New password" required>
              <input type="password" value={form.new_password} onChange={set('new_password')} required minLength={6} autoComplete="new-password" />
            </Field>
            <Field label="Confirm new password" required>
              <input type="password" value={form.confirm} onChange={set('confirm')} required autoComplete="new-password" />
            </Field>
            <div className="form-actions">
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Changing…' : 'Change password'}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  )
}
