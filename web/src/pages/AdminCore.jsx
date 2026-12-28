import { useState } from 'react'
import { api, asList, qs } from '../api.js'
import {
  Badge, Confirm, Empty, ErrorBox, Field, Modal, PageHead, Spinner, Stat,
  fmtDate, fmtTime, monthISO, titleCase, todayISO, useAsync, useSubmit,
} from '../components/ui.jsx'
import { AttendanceTable, BranchSelect, useBranches } from './shared.jsx'

/* ---------------- Overview ---------------- */
export function Overview() {
  const [branchId, setBranchId] = useState('')
  const [date, setDate] = useState(todayISO())
  const branches = useBranches(true)
  const { data, loading, error, reload } = useAsync(
    () => api(`/dashboard/overview${qs({ branch_id: branchId, date })}`), [branchId, date])
  const d = data || {}
  const branchRows = d.branches || []

  return (
    <>
      <PageHead title="Overview" sub="Attendance at a glance across your school" />
      <div className="filters">
        <BranchSelect branches={branches.data} value={branchId} onChange={setBranchId} />
        <Field label="Date"><input type="date" value={date} max={todayISO()} onChange={e => setDate(e.target.value)} /></Field>
      </div>
      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} /> : (
        <>
          <div className="grid grid-stats">
            <Stat label="Total teachers" value={d.total_teachers} />
            <Stat label="Present" value={d.present_today} />
            <Stat label="Absent" value={d.absent_today} />
            <Stat label="Late" value={d.late_today} />
            <Stat label="On leave" value={d.on_leave_today} />
            <Stat label="Missing check-outs" value={d.missing_checkouts} />
            <Stat label="Attendance" value={d.attendance_percentage != null ? `${Number(d.attendance_percentage).toFixed(1)}%` : '—'} />
          </div>
          <div className="card">
            <div className="card-head"><h2>By branch</h2><span className="muted small">{fmtDate(date)}</span></div>
            {!branchRows.length ? <Empty title="No branch data" hint="Add a branch and teachers to see attendance here." /> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Branch</th><th>Total</th><th>Present</th><th>Late</th><th>Absent</th><th>On leave</th><th>Attendance</th></tr></thead>
                <tbody>
                  {branchRows.map(b => (
                    <tr key={b.branch_id}>
                      <td className="cell-main">{b.branch_name}</td>
                      <td>{b.total ?? '—'}</td><td>{b.present ?? '—'}</td><td>{b.late ?? '—'}</td>
                      <td>{b.absent ?? '—'}</td><td>{b.on_leave ?? '—'}</td>
                      <td>{b.attendance_percentage != null ? `${Number(b.attendance_percentage).toFixed(1)}%`
                        : b.total ? `${Math.min(100, ((b.present || 0) + (b.late || 0)) / b.total * 100).toFixed(1)}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </div>
        </>
      )}
    </>
  )
}

/* ---------------- Branches ---------------- */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const blankBranch = {
  name: '', address: '', latitude: '', longitude: '', geofence_radius_m: 100,
  reporting_time: '08:00', closing_time: '14:00', grace_period_minutes: 5,
  break_duration_minutes: 30, working_days: [0, 1, 2, 3, 4],
}
const timeVal = v => (v ? String(v).slice(0, 5) : '')

function BranchForm({ initial, onClose, onSaved }) {
  const [form, setForm] = useState(initial ? {
    ...blankBranch, ...initial,
    reporting_time: timeVal(initial.reporting_time), closing_time: timeVal(initial.closing_time),
    working_days: initial.working_days ?? [0, 1, 2, 3, 4],
  } : blankBranch)
  const { busy, run } = useSubmit()
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))
  const toggleDay = d => setForm(f => ({
    ...f, working_days: f.working_days.includes(d) ? f.working_days.filter(x => x !== d) : [...f.working_days, d].sort(),
  }))
  const useMyLocation = () => {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition(
      pos => setForm(f => ({ ...f, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) })),
      () => {}, { enableHighAccuracy: true, timeout: 10000 })
  }
  const submit = async e => {
    e.preventDefault()
    const body = {
      name: form.name.trim(), address: form.address?.trim() || null,
      latitude: Number(form.latitude), longitude: Number(form.longitude),
      geofence_radius_m: Number(form.geofence_radius_m),
      reporting_time: form.reporting_time, closing_time: form.closing_time,
      grace_period_minutes: Number(form.grace_period_minutes),
      break_duration_minutes: Number(form.break_duration_minutes),
      working_days: form.working_days,
    }
    try {
      await run(() => initial
        ? api(`/branches/${initial.id}`, { method: 'PATCH', body })
        : api('/branches', { method: 'POST', body }),
        initial ? 'Branch updated.' : 'Branch created.')
      onSaved(); onClose()
    } catch { /* toast shown */ }
  }
  return (
    <Modal title={initial ? `Edit ${initial.name}` : 'Add branch'} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Branch name" required><input value={form.name} onChange={set('name')} required placeholder="Main Campus" /></Field>
          <Field label="Address"><input value={form.address || ''} onChange={set('address')} placeholder="Street, city" /></Field>
          <Field label="Latitude" required hint="GPS centre of the branch">
            <input type="number" step="any" min="-90" max="90" value={form.latitude} onChange={set('latitude')} required placeholder="31.520400" />
          </Field>
          <Field label="Longitude" required>
            <input type="number" step="any" min="-180" max="180" value={form.longitude} onChange={set('longitude')} required placeholder="74.358700" />
          </Field>
          <Field label="Geofence radius (metres)" required hint="Teachers must scan within this distance">
            <input type="number" min="10" max="5000" value={form.geofence_radius_m} onChange={set('geofence_radius_m')} required />
          </Field>
          <div className="field">
            <span className="field-label">Current location</span>
            <button type="button" className="btn btn-ghost" onClick={useMyLocation}>Use my location</button>
            <span className="field-hint">Fills latitude/longitude from this device</span>
          </div>
          <Field label="Reporting time" required><input type="time" value={form.reporting_time} onChange={set('reporting_time')} required /></Field>
          <Field label="Closing time" required><input type="time" value={form.closing_time} onChange={set('closing_time')} required /></Field>
          <Field label="Grace period (minutes)"><input type="number" min="0" max="120" value={form.grace_period_minutes} onChange={set('grace_period_minutes')} /></Field>
          <Field label="Break duration (minutes)"><input type="number" min="0" max="480" value={form.break_duration_minutes} onChange={set('break_duration_minutes')} /></Field>
        </div>
        <div className="field" style={{ marginTop: 16 }}>
          <span className="field-label">Working days</span>
          <div className="working-days">
            {DAYS.map((d, i) => (
              <button type="button" key={d} aria-pressed={form.working_days.includes(i)}
                className={`day-chip${form.working_days.includes(i) ? ' on' : ''}`} onClick={() => toggleDay(i)}>{d}</button>
            ))}
          </div>
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Create branch'}</button>
        </div>
      </form>
    </Modal>
  )
}

export function Branches() {
  const { data, loading, error, reload } = useBranches(true)
  const [editing, setEditing] = useState(null) // null | 'new' | branch
  const [confirm, setConfirm] = useState(null)
  const { busy, run } = useSubmit()
  const rows = data || []

  const toggleActive = async b => {
    try {
      await run(() => api(`/branches/${b.id}/${b.is_active ? 'deactivate' : 'activate'}`, { method: 'POST' }),
        b.is_active ? `${b.name} deactivated.` : `${b.name} activated.`)
      setConfirm(null); reload()
    } catch { /* toast shown */ }
  }

  return (
    <>
      <PageHead title="Branches" sub="Campuses, GPS geofences and schedules">
        <button className="btn btn-primary" onClick={() => setEditing('new')}>+ Add branch</button>
      </PageHead>
      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
        : !rows.length ? <div className="card"><Empty title="No branches yet" hint="Create your first branch to assign teachers and generate QR codes." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Branch</th><th>Schedule</th><th>Geofence</th><th>Working days</th><th>Teachers</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map(b => (
                <tr key={b.id}>
                  <td><div className="cell-main">{b.name}</div><div className="cell-sub">{b.address || '—'}</div></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtTime(b.reporting_time)} – {fmtTime(b.closing_time)}
                    <div className="cell-sub">Grace {b.grace_period_minutes ?? 0} min · Break {b.break_duration_minutes ?? 0} min</div></td>
                  <td>{b.geofence_radius_m} m<div className="cell-sub">{b.latitude}, {b.longitude}</div></td>
                  <td>{(b.working_days || []).map(d => DAYS[d]).join(', ') || '—'}</td>
                  <td>{b.teacher_count ?? '—'}</td>
                  <td><Badge value={b.is_active ? 'active' : 'inactive'} /></td>
                  <td><div className="row-actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing(b)}>Edit</button>
                    <button className={`btn btn-sm ${b.is_active ? 'btn-danger' : 'btn-ghost'}`} onClick={() => setConfirm(b)}>
                      {b.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      {editing && <BranchForm initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {confirm && (
        <Confirm
          title={confirm.is_active ? 'Deactivate branch?' : 'Activate branch?'}
          message={confirm.is_active
            ? `${confirm.name} will be deactivated. Teachers assigned there will not be able to mark attendance until it is reactivated.`
            : `${confirm.name} will become active again.`}
          confirmLabel={confirm.is_active ? 'Deactivate' : 'Activate'} danger={confirm.is_active}
          busy={busy} onClose={() => setConfirm(null)} onConfirm={() => toggleActive(confirm)} />
      )}
    </>
  )
}

/* ---------------- Teachers ---------------- */
function TeacherForm({ initial, branches, onClose, onSaved }) {
  const [form, setForm] = useState({
    full_name: initial?.full_name || '', email: initial?.email || '', phone: initial?.phone || '',
    branch_id: initial?.branch_id || '', password: '', employee_code: initial?.employee_code || '',
    reporting_time: timeVal(initial?.schedule?.reporting_time || initial?.reporting_time),
    closing_time: timeVal(initial?.schedule?.closing_time || initial?.closing_time),
  })
  const { busy, run } = useSubmit()
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))
  const submit = async e => {
    e.preventDefault()
    const base = {
      full_name: form.full_name.trim(), email: form.email.trim(),
      phone: form.phone.trim() || null, branch_id: form.branch_id || null,
      employee_code: form.employee_code.trim() || null,
      ...(form.reporting_time ? { reporting_time: form.reporting_time } : {}),
      ...(form.closing_time ? { closing_time: form.closing_time } : {}),
    }
    try {
      await run(() => initial
        ? api(`/teachers/${initial.id}`, { method: 'PATCH', body: base })
        : api('/teachers', { method: 'POST', body: { ...base, password: form.password } }),
        initial ? 'Teacher updated.' : 'Teacher created.')
      onSaved(); onClose()
    } catch { /* toast shown */ }
  }
  return (
    <Modal title={initial ? `Edit ${initial.full_name}` : 'Add teacher'} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Full name" required><input value={form.full_name} onChange={set('full_name')} required /></Field>
          <Field label="Email" required><input type="email" value={form.email} onChange={set('email')} required /></Field>
          <Field label="Phone"><input value={form.phone} onChange={set('phone')} placeholder="+92 …" /></Field>
          <Field label="Employee code"><input value={form.employee_code} onChange={set('employee_code')} placeholder="EMP-001" /></Field>
          <Field label="Branch" required={!initial}>
            <select value={form.branch_id} onChange={set('branch_id')} required={!initial}>
              <option value="">Select branch…</option>
              {(branches || []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          {!initial && (
            <Field label="Temporary password" required hint="Share it with the teacher; they can change it later">
              <input type="text" value={form.password} onChange={set('password')} required minLength={6} />
            </Field>
          )}
          <Field label="Reporting time (optional)" hint="Leave blank to use branch schedule">
            <input type="time" value={form.reporting_time} onChange={set('reporting_time')} />
          </Field>
          <Field label="Closing time (optional)"><input type="time" value={form.closing_time} onChange={set('closing_time')} /></Field>
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Create teacher'}</button>
        </div>
      </form>
    </Modal>
  )
}

function TeacherAttendanceModal({ teacher, onClose }) {
  const [month, setMonth] = useState(monthISO())
  const { data, loading, error, reload } = useAsync(async () => {
    const [y, m] = month.split('-').map(Number)
    const from = `${month}-01`
    const to = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
    return asList(await api(`/attendance${qs({ teacher_id: teacher.id, date_from: from, date_to: to })}`))
  }, [month, teacher.id])
  return (
    <Modal title={`${teacher.full_name} — attendance`} onClose={onClose} wide>
      <div className="filters">
        <Field label="Month"><input type="month" value={month} max={monthISO()} onChange={e => setMonth(e.target.value)} /></Field>
      </div>
      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
        : <AttendanceTable rows={data} showTeacher={false} />}
    </Modal>
  )
}

export function Teachers() {
  const [search, setSearch] = useState('')
  const [branchId, setBranchId] = useState('')
  const [includeInactive, setIncludeInactive] = useState(false)
  const branches = useBranches(true)
  const { data, loading, error, reload } = useAsync(
    () => api(`/teachers${qs({ branch_id: branchId, search: search.trim(), include_inactive: includeInactive || undefined })}`).then(d => asList(d)),
    [branchId, includeInactive])
  const [editing, setEditing] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [transfer, setTransfer] = useState(null)
  const [reset, setReset] = useState(null)
  const [viewing, setViewing] = useState(null)
  const { busy, run } = useSubmit()
  const rows = (data || []).filter(t =>
    !search.trim() || `${t.full_name} ${t.email} ${t.employee_code || ''}`.toLowerCase().includes(search.trim().toLowerCase()))

  const toggleActive = async t => {
    try {
      await run(() => api(`/teachers/${t.id}/${t.is_active ? 'deactivate' : 'activate'}`, { method: 'POST' }),
        t.is_active ? `${t.full_name} deactivated.` : `${t.full_name} activated.`)
      setConfirm(null); reload()
    } catch { /* toast shown */ }
  }

  return (
    <>
      <PageHead title="Teachers" sub="Accounts, branch assignments and access">
        <button className="btn btn-primary" onClick={() => setEditing('new')}>+ Add teacher</button>
      </PageHead>
      <div className="filters">
        <Field label="Search"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, email or code…" /></Field>
        <BranchSelect branches={branches.data} value={branchId} onChange={setBranchId} />
        <label className="check-row" style={{ paddingBottom: 10 }}>
          <input type="checkbox" checked={includeInactive} onChange={e => setIncludeInactive(e.target.checked)} /> Include inactive
        </label>
      </div>
      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
        : !rows.length ? <div className="card"><Empty title="No teachers found" hint="Add a teacher or adjust the filters." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Teacher</th><th>Branch</th><th>Schedule</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map(t => (
                <tr key={t.id}>
                  <td><div className="cell-main">{t.full_name}</div>
                    <div className="cell-sub">{t.email}{t.employee_code ? ` · ${t.employee_code}` : ''}{t.phone ? ` · ${t.phone}` : ''}</div></td>
                  <td>{t.branch_name || <span className="muted">Unassigned</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {t.schedule ? `${fmtTime(t.schedule.reporting_time)} – ${fmtTime(t.schedule.closing_time)}` : 'Branch default'}
                  </td>
                  <td><Badge value={t.is_active ? 'active' : 'inactive'} /></td>
                  <td><div className="row-actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => setViewing(t)}>Attendance</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing(t)}>Edit</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setTransfer(t)}>Transfer</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setReset(t)}>Reset password</button>
                    <button className={`btn btn-sm ${t.is_active ? 'btn-danger' : 'btn-ghost'}`} onClick={() => setConfirm(t)}>
                      {t.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}

      {editing && (
        <TeacherForm initial={editing === 'new' ? null : editing} branches={branches.data}
          onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {viewing && <TeacherAttendanceModal teacher={viewing} onClose={() => setViewing(null)} />}
      {confirm && (
        <Confirm title={confirm.is_active ? 'Deactivate teacher?' : 'Activate teacher?'}
          message={confirm.is_active
            ? `${confirm.full_name} will no longer be able to sign in or mark attendance. Past records are kept.`
            : `${confirm.full_name} will be able to sign in and mark attendance again.`}
          confirmLabel={confirm.is_active ? 'Deactivate' : 'Activate'} danger={confirm.is_active}
          busy={busy} onClose={() => setConfirm(null)} onConfirm={() => toggleActive(confirm)} />
      )}
      {transfer && (
        <TransferModal teacher={transfer} branches={branches.data} onClose={() => setTransfer(null)} onSaved={reload} />
      )}
      {reset && <ResetPasswordModal teacher={reset} onClose={() => setReset(null)} />}
    </>
  )
}

function TransferModal({ teacher, branches, onClose, onSaved }) {
  const [branchId, setBranchId] = useState('')
  const { busy, run } = useSubmit()
  const submit = async e => {
    e.preventDefault()
    try {
      await run(() => api(`/teachers/${teacher.id}/transfer`, { method: 'POST', body: { branch_id: branchId } }),
        `${teacher.full_name} transferred. Past attendance keeps the previous branch.`)
      onSaved(); onClose()
    } catch { /* toast shown */ }
  }
  return (
    <Modal title={`Transfer ${teacher.full_name}`} onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <p className="muted">Current branch: <strong>{teacher.branch_name || 'Unassigned'}</strong>. Attendance history is preserved.</p>
        <Field label="New branch" required>
          <select value={branchId} onChange={e => setBranchId(e.target.value)} required>
            <option value="">Select branch…</option>
            {(branches || []).filter(b => b.id !== teacher.branch_id).map(b => (
              <option key={b.id} value={b.id}>{b.name}{b.is_active === false ? ' (inactive)' : ''}</option>
            ))}
          </select>
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Transferring…' : 'Transfer teacher'}</button>
        </div>
      </form>
    </Modal>
  )
}

function ResetPasswordModal({ teacher, onClose }) {
  const [password, setPassword] = useState('')
  const { busy, run } = useSubmit()
  const submit = async e => {
    e.preventDefault()
    try {
      await run(() => api(`/teachers/${teacher.id}/reset-password`, { method: 'POST', body: { new_password: password } }),
        `Password reset for ${teacher.full_name}.`)
      onClose()
    } catch { /* toast shown */ }
  }
  return (
    <Modal title={`Reset password — ${teacher.full_name}`} onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <Field label="New password" required hint="Share it securely with the teacher">
          <input type="text" value={password} onChange={e => setPassword(e.target.value)} required minLength={6} autoComplete="new-password" />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Resetting…' : 'Reset password'}</button>
        </div>
      </form>
    </Modal>
  )
}

export { titleCase }
