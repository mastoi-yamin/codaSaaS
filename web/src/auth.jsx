import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api, tokens } from './api.js'
import { Spinner, useToast } from './components/ui.jsx'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('user')) } catch { return null }
  })
  const [ready, setReady] = useState(!tokens.access)

  useEffect(() => {
    if (!tokens.access) { setReady(true); return }
    api('/auth/me')
      .then(u => { setUser(u); localStorage.setItem('user', JSON.stringify(u)) })
      .catch(() => { tokens.clear(); setUser(null) })
      .finally(() => setReady(true))
  }, [])

  const signIn = useCallback(data => {
    tokens.set(data.access_token, data.refresh_token)
    if (data.user) { setUser(data.user); localStorage.setItem('user', JSON.stringify(data.user)) }
  }, [])

  const logout = useCallback(async () => {
    const refresh = tokens.refresh
    tokens.clear(); setUser(null)
    if (refresh) {
      try { await api('/auth/logout', { method: 'POST', body: { refresh_token: refresh }, noAuth: true }) } catch { /* already signed out locally */ }
    }
  }, [])

  const refreshUser = useCallback(async () => {
    const u = await api('/auth/me')
    setUser(u); localStorage.setItem('user', JSON.stringify(u))
    return u
  }, [])

  return <AuthCtx.Provider value={{ user, ready, signIn, logout, refreshUser }}>{children}</AuthCtx.Provider>
}

export const homeFor = user => (user?.role === 'super_admin' ? '/admin' : '/teacher')

export function RequireRole({ role }) {
  const { user, ready } = useAuth()
  const location = useLocation()
  if (!ready) return <div className="boot"><Spinner label="Loading your workspace…" /></div>
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (user.role !== role) return <Navigate to={homeFor(user)} replace />
  return <Outlet />
}

const ADMIN_NAV = [
  ['/admin', 'Overview', true],
  ['/admin/branches', 'Branches'],
  ['/admin/teachers', 'Teachers'],
  ['/admin/attendance', 'Attendance'],
  ['/admin/qr', 'QR Management'],
  ['/admin/leave', 'Leave Requests'],
  ['/admin/reports', 'Reports'],
  ['/admin/holidays', 'Holidays'],
  ['/admin/announcements', 'Announcements'],
  ['/admin/notifications', 'Notifications'],
  ['/admin/audit-logs', 'Audit Logs'],
  ['/admin/settings', 'Settings'],
]
const TEACHER_NAV = [
  ['/teacher', 'Dashboard', true],
  ['/teacher/attendance', 'My Attendance'],
  ['/teacher/scan', 'Scan QR'],
  ['/teacher/leave', 'Leave'],
  ['/teacher/notifications', 'Notifications'],
  ['/teacher/profile', 'Profile'],
]

export function Layout({ role }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const nav = role === 'super_admin' ? ADMIN_NAV : TEACHER_NAV
  const initials = (user?.full_name || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()

  const onLogout = async () => {
    await logout()
    toast('You have been signed out.')
    navigate('/login', { replace: true })
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">✓</span>
          <span className="brand-text">
            <strong>{user?.organization_name || 'CodaSaaS'}</strong>
            <small>{user?.organization_code || ''}</small>
          </span>
        </div>
        <nav className="nav" aria-label="Main">
          {nav.map(([to, label, end]) => (
            <NavLink key={to} to={to} end={!!end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="user-chip">
            <span className="avatar" aria-hidden="true">{initials}</span>
            <span className="user-chip-text">
              <strong>{user?.full_name}</strong>
              <small>{role === 'super_admin' ? 'Super Admin' : `Teacher${user?.branch_name ? ` · ${user.branch_name}` : ''}`}</small>
            </span>
          </div>
          <button className="btn btn-ghost btn-block" onClick={onLogout}>Sign out</button>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <div className="topbar-org">
            <strong>{user?.organization_name || 'CodaSaaS'}</strong>
            {user?.organization_code && <span className="org-code">{user.organization_code}</span>}
          </div>
          <div className="topbar-user">
            <span className="avatar" aria-hidden="true">{initials}</span>
            <span className="topbar-user-text">
              <strong>{user?.full_name}</strong>
              <small>{role === 'super_admin' ? 'Super Admin' : 'Teacher'}</small>
            </span>
            <button className="btn btn-ghost btn-sm" onClick={onLogout}>Sign out</button>
          </div>
        </header>
        <main className="main"><Outlet /></main>
      </div>
    </div>
  )
}
