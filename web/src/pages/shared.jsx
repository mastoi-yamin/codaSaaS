import { api, asList } from '../api.js'
import { Badge, Empty, ErrorBox, PageHead, Spinner, fmtDate, fmtDateTime, fmtHours, fmtTime, useAsync, useSubmit } from '../components/ui.jsx'

export function AttendanceTable({ rows, showTeacher = true, showBranch = true, actions }) {
  if (!rows?.length) return <Empty title="No attendance records" hint="Records will appear here once teachers check in." />
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Date</th>{showTeacher && <th>Teacher</th>}{showBranch && <th>Branch</th>}
            <th>Check-in</th><th>Check-out</th><th>Hours</th><th>Status</th><th>Source</th>
            {actions && <th>Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const missingOut = r.check_in && !r.check_out
            return (
              <tr key={r.id} className={r.is_late || r.status === 'late' ? 'row-warn' : missingOut ? 'row-bad' : ''}>
                <td>{fmtDate(r.date)}</td>
                {showTeacher && <td className="cell-main">{r.teacher_name || '—'}</td>}
                {showBranch && <td>{r.branch_name || '—'}</td>}
                <td>{fmtTime(r.check_in)}{(r.is_late || r.status === 'late') && <> <Badge value="late" /></>}</td>
                <td>{r.check_out ? fmtTime(r.check_out) : r.check_in ? <span className="badge badge-absent">Missing</span> : '—'}
                  {r.early_departure && <> <span className="badge badge-late">Early</span></>}</td>
                <td>{fmtHours(r.working_hours)}</td>
                <td><Badge value={r.status} /></td>
                <td><Badge value={r.source} /></td>
                {actions && <td><div className="row-actions">{actions(r)}</div></td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function LeaveTable({ rows, actions, showTeacher = true }) {
  if (!rows?.length) return <Empty title="No leave applications" />
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {showTeacher && <th>Teacher</th>}<th>Type</th><th>Dates</th><th>Reason</th>
            <th>Document</th><th>Status</th><th>Admin comment</th>{actions && <th>Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(l => (
            <tr key={l.id}>
              {showTeacher && (
                <td><div className="cell-main">{l.teacher_name || '—'}</div><div className="cell-sub">{l.branch_name || ''}</div></td>
              )}
              <td><Badge value={l.leave_type} /></td>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(l.start_date)}<br />→ {fmtDate(l.end_date)}</td>
              <td style={{ minWidth: 150 }}>{l.reason || '—'}</td>
              <td>{l.document_filename || <span className="muted">—</span>}</td>
              <td><Badge value={l.status} /></td>
              <td>{l.admin_comment || <span className="muted">—</span>}</td>
              {actions && <td><div className="row-actions">{actions(l)}</div></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function NotificationsPage() {
  const { data, loading, error, reload } = useAsync(() => api('/notifications').then(d => asList(d)))
  const { busy, run } = useSubmit()
  const rows = data || []
  const unread = rows.filter(n => !(n.is_read ?? n.read)).length

  const markRead = n => run(async () => {
    await api(`/notifications/${n.id}/read`, { method: 'PATCH' })
    reload()
  }).catch(() => {})
  const markAll = () => run(async () => {
    await api('/notifications/read-all', { method: 'POST' })
    reload()
  }, 'All notifications marked as read.').catch(() => {})

  return (
    <>
      <PageHead title="Notifications" sub={unread ? `${unread} unread` : 'You are all caught up'}>
        {unread > 0 && <button className="btn btn-ghost" onClick={markAll} disabled={busy}>Mark all read</button>}
      </PageHead>
      <div className="card">
        {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} />
          : !rows.length ? <Empty title="No notifications" hint="Announcements and updates will appear here." />
          : rows.map(n => {
            const read = n.is_read ?? n.read
            return (
              <div key={n.id} className={`notif${read ? '' : ' unread'}`}>
                <span className={`notif-dot${read ? ' read' : ''}`} aria-hidden="true" />
                <div className="notif-body">
                  <div className="notif-title">{n.title || 'Notification'}</div>
                  <p className="muted" style={{ margin: '2px 0' }}>{n.body || n.message || ''}</p>
                  <span className="small muted">{fmtDateTime(n.created_at)}</span>
                </div>
                {!read && <button className="btn btn-ghost btn-sm" onClick={() => markRead(n)} disabled={busy}>Mark read</button>}
              </div>
            )
          })}
      </div>
    </>
  )
}

export function BranchSelect({ branches, value, onChange, allLabel = 'All branches', label = 'Branch' }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <select value={value} onChange={e => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {(branches || []).map(b => <option key={b.id} value={b.id}>{b.name}{b.is_active === false ? ' (inactive)' : ''}</option>)}
      </select>
    </label>
  )
}

export const useBranches = (includeInactive = false) =>
  useAsync(() => api(`/branches?include_inactive=${includeInactive}`).then(d => asList(d)), [includeInactive])
