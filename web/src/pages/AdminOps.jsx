import { useEffect, useState } from 'react'
import { api, apiDownload, asList, qs } from '../api.js'
import {
  Badge, Confirm, Empty, ErrorBox, Field, Modal, PageHead, Spinner, Stat,
  fmtDate, fmtDateTime, fmtTime, titleCase, todayISO, useAsync, useSubmit,
} from '../components/ui.jsx'
import { AttendanceTable, BranchSelect, LeaveTable, useBranches } from './shared.jsx'

const useTeachers = () => useAsync(() => api('/teachers?include_inactive=true').then(d => asList(d)))

/* ---------------- Attendance (admin) ---------------- */
function CorrectionModal({ record, onClose, onSaved }) {
  const toLocal = v => {
    if (!v) return ''
    const d = new Date(v)
    if (isNaN(d)) return ''
    const pad = n => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const [form, setForm] = useState({
    check_in: toLocal(record.check_in), check_out: toLocal(record.check_out),
    status: record.status || 'present', reason: '',
  })
  const { busy, run } = useSubmit()
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))
  const submit = async e => {
    e.preventDefault()
    const body = { status: form.status, reason: form.reason.trim() }
    if (form.check_in) body.check_in = new Date(form.check_in).toISOString()
    if (form.check_out) body.check_out = new Date(form.check_out).toISOString()
    try {
      await run(() => api(`/attendance/${record.id}/correct`, { method: 'POST', body }), 'Attendance corrected.')
      onSaved(); onClose()
    } catch { /* toast shown */ }
  }
  return (
    <Modal title={`Correct attendance — ${record.teacher_name || ''}`} onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <p className="muted">{fmtDate(record.date)} · {record.branch_name || ''} · currently {fmtTime(record.check_in)} → {fmtTime(record.check_out)} ({titleCase(record.status)})</p>
        <div className="form-grid">
          <Field label="Check-in"><input type="datetime-local" value={form.check_in} onChange={set('check_in')} /></Field>
          <Field label="Check-out"><input type="datetime-local" value={form.check_out} onChange={set('check_out')} /></Field>
          <Field label="Status">
            <select value={form.status} onChange={set('status')}>
              {['present', 'late', 'absent', 'on_leave', 'half_day'].map(s => <option key={s} value={s}>{titleCase(s)}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Reason" required hint="Recorded in the correction audit trail">
          <textarea value={form.reason} onChange={set('reason')} required placeholder="e.g. Teacher forgot to scan check-out; verified with branch office." />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save correction'}</button>
        </div>
      </form>
    </Modal>
  )
}

export function AdminAttendance() {
  const [tab, setTab] = useState('live')
  const [branchId, setBranchId] = useState('')
  const [teacherId, setTeacherId] = useState('')
  const [date, setDate] = useState(todayISO())
  const [status, setStatus] = useState('')
  const [correcting, setCorrecting] = useState(null)
  const branches = useBranches(true)
  const teachers = useTeachers()

  const live = useAsync(async () => {
    if (tab !== 'live') return null
    const d = await api(`/attendance/live${qs({ branch_id: branchId })}`)
    return { rows: asList(d), counts: d?.counts || d?.summary || d || {} }
  }, [tab, branchId])
  const history = useAsync(async () => {
    if (tab !== 'history') return null
    return asList(await api(`/attendance${qs({ date, branch_id: branchId, teacher_id: teacherId, status })}`))
  }, [tab, date, branchId, teacherId, status])
  const corrections = useAsync(async () => {
    if (tab !== 'corrections') return null
    return asList(await api('/attendance/corrections'))
  }, [tab])

  const current = tab === 'live' ? live : tab === 'history' ? history : corrections
  const counts = live.data?.counts || {}

  return (
    <>
      <PageHead title="Attendance" sub="Live check-ins, history and manual corrections" />
      <div className="tabs" role="tablist">
        {[['live', 'Live today'], ['history', 'History'], ['corrections', 'Corrections']].map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab !== 'corrections' && (
        <div className="filters">
          <BranchSelect branches={branches.data} value={branchId} onChange={setBranchId} />
          {tab === 'history' && (
            <>
              <Field label="Date"><input type="date" value={date} max={todayISO()} onChange={e => setDate(e.target.value)} /></Field>
              <Field label="Teacher">
                <select value={teacherId} onChange={e => setTeacherId(e.target.value)}>
                  <option value="">All teachers</option>
                  {(teachers.data || []).map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}
                </select>
              </Field>
              <Field label="Status">
                <select value={status} onChange={e => setStatus(e.target.value)}>
                  <option value="">All statuses</option>
                  {['present', 'late', 'absent', 'on_leave', 'half_day'].map(s => <option key={s} value={s}>{titleCase(s)}</option>)}
                </select>
              </Field>
            </>
          )}
          <button className="btn btn-ghost" onClick={current.reload}>Refresh</button>
        </div>
      )}

      {current.loading ? <Spinner /> : current.error ? <ErrorBox error={current.error} onRetry={current.reload} />
        : tab === 'live' ? (
          <>
            <div className="grid grid-stats">
              <Stat label="Checked in" value={counts.present_today ?? counts.present ?? live.data.rows.filter(r => r.check_in).length} />
              <Stat label="Late" value={counts.late_today ?? counts.late ?? live.data.rows.filter(r => r.is_late || r.status === 'late').length} />
              <Stat label="Absent" value={counts.absent_today ?? counts.absent ?? '—'} />
              <Stat label="On leave" value={counts.on_leave_today ?? counts.on_leave ?? '—'} />
              <Stat label="Missing check-outs" value={counts.missing_checkouts ?? live.data.rows.filter(r => r.check_in && !r.check_out).length} />
            </div>
            <AttendanceTable rows={live.data.rows}
              actions={r => <button className="btn btn-ghost btn-sm" onClick={() => setCorrecting(r)}>Correct</button>} />
          </>
        ) : tab === 'history' ? (
          <AttendanceTable rows={history.data}
            actions={r => <button className="btn btn-ghost btn-sm" onClick={() => setCorrecting(r)}>Correct</button>} />
        ) : !corrections.data?.length ? (
          <div className="card"><Empty title="No corrections yet" hint="Manual corrections will be listed here with their reasons." /></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>When</th><th>Teacher</th><th>Date</th><th>Change</th><th>Reason</th><th>Corrected by</th></tr></thead>
            <tbody>
              {corrections.data.map(c => (
                <tr key={c.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(c.created_at)}</td>
                  <td className="cell-main">{c.teacher_name || c.attendance?.teacher_name || '—'}</td>
                  <td>{fmtDate(c.date || c.attendance_date || c.attendance?.date)}</td>
                  <td className="small">
                    {c.original && c.new ? `${summarize(c.original)} → ${summarize(c.new)}`
                      : c.old_value || c.new_value ? `${summarize(c.old_value)} → ${summarize(c.new_value)}`
                      : c.details || '—'}
                  </td>
                  <td>{c.reason || '—'}</td>
                  <td>{c.corrected_by_name || c.created_by_name || c.admin_name || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      {correcting && (
        <CorrectionModal record={correcting} onClose={() => setCorrecting(null)}
          onSaved={() => { live.reload(); history.reload(); corrections.reload() }} />
      )}
    </>
  )
}
function summarize(v) {
  if (v == null) return '—'
  if (typeof v !== 'object') return String(v)
  const parts = []
  if (v.check_in) parts.push(`in ${fmtTime(v.check_in)}`)
  if (v.check_out) parts.push(`out ${fmtTime(v.check_out)}`)
  if (v.status) parts.push(titleCase(v.status))
  return parts.join(', ') || JSON.stringify(v)
}

/* ---------------- QR Management ---------------- */
export function QrManagement() {
  const branches = useBranches(true)
  const [branchId, setBranchId] = useState('')
  const [confirm, setConfirm] = useState(null) // {type:'generate'|'revoke', action?, qr?}
  const [poster, setPoster] = useState(null)
  const { busy, run, toast } = useSubmit()

  useEffect(() => {
    if (!branchId && branches.data?.length) setBranchId(branches.data.find(b => b.is_active)?.id || branches.data[0].id)
  }, [branches.data, branchId])

  const branch = (branches.data || []).find(b => b.id === branchId)
  const qr = useAsync(async () => {
    if (!branchId) return []
    return asList(await api(`/qr/branches/${branchId}`))
  }, [branchId])
  const history = useAsync(async () => {
    if (!branchId) return []
    return asList(await api(`/qr/history${qs({ branch_id: branchId })}`))
  }, [branchId])

  const activeFor = action => (qr.data || []).find(q => q.action === action && q.is_active)

  const doGenerate = async action => {
    try {
      await run(() => api(`/qr/branches/${branchId}/generate`, { method: 'POST', body: { action } }),
        `${titleCase(action)} QR generated. The previous code no longer works.`)
      setConfirm(null); qr.reload(); history.reload()
    } catch { /* toast shown */ }
  }
  const doRevoke = async item => {
    try {
      await run(() => api(`/qr/${item.id}/revoke`, { method: 'POST' }), 'QR code revoked.')
      setConfirm(null); qr.reload(); history.reload()
    } catch { /* toast shown */ }
  }
  const download = async (item, kind) => {
    try {
      await run(() => apiDownload(`/qr/${item.id}/${kind}`,
        `${branch?.name || 'branch'}-${item.action}-qr.${kind === 'png' ? 'png' : 'pdf'}`))
      toast(kind === 'png' ? 'QR image downloaded.' : 'Poster PDF downloaded.')
    } catch { /* toast shown */ }
  }
  const printPoster = item => {
    setPoster(item)
    setTimeout(() => window.print(), 350)
  }

  const renderCard = action => {
    const item = activeFor(action)
    const label = action === 'check_in' ? 'Check-in' : 'Check-out'
    return (
      <div className="card qr-card" key={action}>
        <div className="card-head" style={{ justifyContent: 'center' }}>
          <h2>{label} QR</h2>
          {item ? <Badge value="active" /> : <Badge value="inactive" />}
        </div>
        <p className="muted small">{branch?.name || ''}{item ? ` · Version ${item.version} · Created ${fmtDateTime(item.created_at)}${item.created_by_name ? ` by ${item.created_by_name}` : ''}` : ''}</p>
        {item?.png_base64
          ? <img className="qr-img" alt={`${label} QR code for ${branch?.name || 'branch'}`} src={`data:image/png;base64,${item.png_base64}`} />
          : <div className="qr-placeholder">{item ? 'QR image unavailable — download the PNG instead.' : `No active ${label.toLowerCase()} QR yet. Generate one and place it at the ${action === 'check_in' ? 'entrance' : 'exit'}.`}</div>}
        <div className="qr-actions">
          <button className="btn btn-primary btn-sm" disabled={!branchId || busy}
            onClick={() => item ? setConfirm({ type: 'generate', action }) : doGenerate(action)}>
            {item ? 'Regenerate' : 'Generate QR'}
          </button>
          {item && <>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => download(item, 'png')}>Download PNG</button>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => download(item, 'pdf')}>Poster PDF</button>
            <button className="btn btn-ghost btn-sm" disabled={!item.png_base64} onClick={() => printPoster(item)}>Print poster</button>
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => setConfirm({ type: 'revoke', qr: item })}>Revoke</button>
          </>}
        </div>
        {item?.qr_token && <div className="qr-token" title="Encoded QR content">Token: {item.qr_token}</div>}
      </div>
    )
  }

  return (
    <>
      <PageHead title="QR Management" sub="One check-in and one check-out code per branch. Regenerating instantly invalidates the old code." />
      <div className="filters">
        <BranchSelect branches={branches.data} value={branchId} onChange={setBranchId} allLabel="Select branch…" />
      </div>
      {branches.loading || qr.loading ? <Spinner />
        : branches.error ? <ErrorBox error={branches.error} onRetry={branches.reload} />
        : !branches.data?.length ? <div className="card"><Empty title="No branches yet" hint="Create a branch first, then generate its QR codes." /></div>
        : qr.error ? <ErrorBox error={qr.error} onRetry={qr.reload} />
        : (
          <>
            <div className="qr-grid">{renderCard('check_in')}{renderCard('check_out')}</div>
            <div className="card section">
              <div className="card-head"><h2>QR history</h2><span className="muted small">{branch?.name}</span></div>
              {history.loading ? <Spinner /> : history.error ? <ErrorBox error={history.error} onRetry={history.reload} />
                : !history.data?.length ? <Empty title="No QR codes generated yet" />
                : (
                  <div className="table-wrap"><table>
                    <thead><tr><th>Action</th><th>Version</th><th>Status</th><th>Created</th><th>Created by</th><th>Revoked</th><th>Revoked by</th></tr></thead>
                    <tbody>
                      {history.data.map(h => (
                        <tr key={h.id}>
                          <td><Badge value={h.action} /></td>
                          <td>v{h.version}</td>
                          <td><Badge value={h.is_active ? 'active' : 'revoked'} /></td>
                          <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(h.created_at)}</td>
                          <td>{h.created_by_name || '—'}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(h.revoked_at)}</td>
                          <td>{h.revoked_by_name || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table></div>
                )}
            </div>
          </>
        )}

      {confirm?.type === 'generate' && (
        <Confirm title="Regenerate QR code?" danger confirmLabel="Regenerate" busy={busy}
          message={`The current ${titleCase(confirm.action)} QR for ${branch?.name} will stop working immediately. You will need to replace the printed poster.`}
          onClose={() => setConfirm(null)} onConfirm={() => doGenerate(confirm.action)} />
      )}
      {confirm?.type === 'revoke' && (
        <Confirm title="Revoke QR code?" danger confirmLabel="Revoke" busy={busy}
          message={`Teachers will no longer be able to ${titleCase(confirm.qr.action).toLowerCase()} with this code at ${branch?.name} until you generate a new one.`}
          onClose={() => setConfirm(null)} onConfirm={() => doRevoke(confirm.qr)} />
      )}
      {poster && (
        <div className="print-poster" aria-hidden="true">
          <h1>{branch?.name}</h1>
          <p className="poster-action">{poster.action === 'check_in' ? 'Scan to Check In' : 'Scan to Check Out'}</p>
          {poster.png_base64 && <img alt="" src={`data:image/png;base64,${poster.png_base64}`} />}
          <p>Open the CodaSaaS app and scan this code.<br />You must be inside the school location.</p>
        </div>
      )}
    </>
  )
}

/* ---------------- Leave (admin) ---------------- */
export function AdminLeave() {
  const [status, setStatus] = useState('pending')
  const [branchId, setBranchId] = useState('')
  const [reviewing, setReviewing] = useState(null) // {leave, decision}
  const branches = useBranches(true)
  const { data, loading, error, reload } = useAsync(
    () => api(`/leave${qs({ status, branch_id: branchId })}`).then(d => asList(d)), [status, branchId])

  return (
    <>
      <PageHead title="Leave Requests" sub="Approve or reject teacher leave applications" />
      <div className="filters">
        <Field label="Status">
          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </Field>
        <BranchSelect branches={branches.data} value={branchId} onChange={setBranchId} />
      </div>
      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
        : (
          <LeaveTable rows={data} actions={l => l.status === 'pending' ? (
            <>
              <button className="btn btn-primary btn-sm" onClick={() => setReviewing({ leave: l, decision: 'approved' })}>Approve</button>
              <button className="btn btn-danger btn-sm" onClick={() => setReviewing({ leave: l, decision: 'rejected' })}>Reject</button>
            </>
          ) : <span className="muted small">{l.reviewed_at ? fmtDate(l.reviewed_at) : ''}</span>} />
        )}
      {reviewing && (
        <ReviewModal {...reviewing} onClose={() => setReviewing(null)} onSaved={reload} />
      )}
    </>
  )
}
function ReviewModal({ leave, decision, onClose, onSaved }) {
  const [comment, setComment] = useState('')
  const { busy, run } = useSubmit()
  const submit = async e => {
    e.preventDefault()
    try {
      await run(() => api(`/leave/${leave.id}/review`, {
        method: 'PATCH', body: { status: decision, admin_comment: comment.trim() || null },
      }), decision === 'approved' ? 'Leave approved. The teacher has been notified.' : 'Leave rejected. The teacher has been notified.')
      onSaved(); onClose()
    } catch { /* toast shown */ }
  }
  return (
    <Modal title={`${decision === 'approved' ? 'Approve' : 'Reject'} leave — ${leave.teacher_name || ''}`} onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <p className="muted">{titleCase(leave.leave_type)} · {fmtDate(leave.start_date)} → {fmtDate(leave.end_date)}<br />{leave.reason}</p>
        <Field label="Comment for the teacher">
          <textarea value={comment} onChange={e => setComment(e.target.value)} placeholder="Optional message…" />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className={`btn ${decision === 'approved' ? 'btn-primary' : 'btn-danger'}`} disabled={busy}>
            {busy ? 'Saving…' : decision === 'approved' ? 'Approve leave' : 'Reject leave'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/* ---------------- Reports ---------------- */
const REPORT_TYPES = [
  ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'],
  ['teacher', 'Per teacher'], ['branch', 'Per branch'], ['late', 'Late arrivals'], ['working_hours', 'Working hours'],
]
export function Reports() {
  const now = new Date()
  const [form, setForm] = useState({
    date_from: new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA'),
    date_to: todayISO(), branch_id: '', teacher_id: '', report_type: 'monthly',
  })
  const branches = useBranches(true)
  const teachers = useTeachers()
  const { busy, run, toast } = useSubmit()
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))

  const summary = useAsync(
    () => api(`/reports/summary${qs({ date_from: form.date_from, date_to: form.date_to, branch_id: form.branch_id, teacher_id: form.teacher_id })}`),
    [form.date_from, form.date_to, form.branch_id, form.teacher_id])
  const rows = summary.data?.rows || asList(summary.data)
  const totals = summary.data?.totals || {}

  const exportFile = async format => {
    try {
      await run(() => apiDownload(
        `/reports/export${qs({ format, date_from: form.date_from, date_to: form.date_to, branch_id: form.branch_id, teacher_id: form.teacher_id, report_type: form.report_type })}`,
        `attendance-report-${form.date_from}-to-${form.date_to}.${format === 'pdf' ? 'pdf' : 'xlsx'}`))
      toast(format === 'pdf' ? 'PDF report downloaded.' : 'Excel report downloaded.')
    } catch { /* toast shown */ }
  }

  const cols = [
    ['teacher_name', 'Teacher'], ['branch_name', 'Branch'], ['present_days', 'Present'],
    ['absent_days', 'Absent'], ['late_days', 'Late'], ['on_leave_days', 'On leave'],
    ['early_departures', 'Early out'], ['missing_checkouts', 'Missing out'],
    ['total_working_hours', 'Hours'], ['attendance_percentage', 'Attendance %'],
  ]
  const presentCols = cols.filter(([k]) => rows.some(r => r[k] != null))

  return (
    <>
      <PageHead title="Reports" sub="Attendance summaries with PDF and Excel export">
        <button className="btn btn-ghost" disabled={busy} onClick={() => exportFile('pdf')}>Export PDF</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => exportFile('xlsx')}>Export Excel</button>
      </PageHead>
      <div className="filters">
        <Field label="From"><input type="date" value={form.date_from} max={form.date_to} onChange={set('date_from')} /></Field>
        <Field label="To"><input type="date" value={form.date_to} min={form.date_from} max={todayISO()} onChange={set('date_to')} /></Field>
        <BranchSelect branches={branches.data} value={form.branch_id} onChange={v => setForm(f => ({ ...f, branch_id: v }))} />
        <Field label="Teacher">
          <select value={form.teacher_id} onChange={set('teacher_id')}>
            <option value="">All teachers</option>
            {(teachers.data || []).map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}
          </select>
        </Field>
        <Field label="Report type">
          <select value={form.report_type} onChange={set('report_type')}>
            {REPORT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
      </div>

      {summary.loading ? <Spinner /> : summary.error ? <ErrorBox error={summary.error} onRetry={summary.reload} />
        : !rows.length ? <div className="card"><Empty title="No data for this period" hint="Try a wider date range or different filters." /></div>
        : (
          <>
            <div className="table-wrap"><table>
              <thead><tr>{presentCols.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.teacher_id || i}>
                    {presentCols.map(([k]) => (
                      <td key={k} className={k === 'teacher_name' ? 'cell-main' : ''}>
                        {r[k] == null ? '—' : k === 'attendance_percentage' ? `${Number(r[k]).toFixed(1)}%`
                          : k === 'total_working_hours' ? Number(r[k]).toFixed(1) : r[k]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {Object.keys(totals).length > 0 && (
                <tfoot><tr>
                  {presentCols.map(([k], i) => (
                    <td key={k} style={{ fontWeight: 750, color: 'var(--ink)', borderTop: '2px solid var(--border-strong)' }}>
                      {i === 0 ? 'Totals' : totals[k] == null ? '' : k === 'attendance_percentage' ? `${Number(totals[k]).toFixed(1)}%`
                        : k === 'total_working_hours' ? Number(totals[k]).toFixed(1) : totals[k]}
                    </td>
                  ))}
                </tr></tfoot>
              )}
            </table></div>
            <p className="muted small" style={{ marginTop: 12 }}>
              {fmtDate(form.date_from)} – {fmtDate(form.date_to)} · {rows.length} teacher{rows.length === 1 ? '' : 's'} ·
              exports use the selected report type ({titleCase(form.report_type)}).
            </p>
          </>
        )}
    </>
  )
}
