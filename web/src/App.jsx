import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, Layout, RequireRole, homeFor, useAuth } from './auth.jsx'
import { ToastProvider, Spinner } from './components/ui.jsx'
import { Login, RegisterSchool } from './pages/AuthPages.jsx'
import { Overview, Branches, Teachers } from './pages/AdminCore.jsx'
import { AdminAttendance, QrManagement, AdminLeave, Reports } from './pages/AdminOps.jsx'
import { Holidays, Announcements, Settings, AuditLogs } from './pages/AdminMisc.jsx'
import { TeacherDashboard, MyAttendance, ScanPage, TeacherLeave, Profile } from './pages/Teacher.jsx'
import { NotificationsPage } from './pages/shared.jsx'

function RootRedirect() {
  const { user, ready } = useAuth()
  if (!ready) return <div className="boot"><Spinner label="Loading…" /></div>
  return <Navigate to={user ? homeFor(user) : '/login'} replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register-school" element={<RegisterSchool />} />

            <Route element={<RequireRole role="super_admin" />}>
              <Route element={<Layout role="super_admin" />}>
                <Route path="/admin" element={<Overview />} />
                <Route path="/admin/branches" element={<Branches />} />
                <Route path="/admin/teachers" element={<Teachers />} />
                <Route path="/admin/attendance" element={<AdminAttendance />} />
                <Route path="/admin/qr" element={<QrManagement />} />
                <Route path="/admin/leave" element={<AdminLeave />} />
                <Route path="/admin/reports" element={<Reports />} />
                <Route path="/admin/holidays" element={<Holidays />} />
                <Route path="/admin/announcements" element={<Announcements />} />
                <Route path="/admin/notifications" element={<NotificationsPage />} />
                <Route path="/admin/audit-logs" element={<AuditLogs />} />
                <Route path="/admin/settings" element={<Settings />} />
                <Route path="/admin/*" element={<Navigate to="/admin" replace />} />
              </Route>
            </Route>

            <Route element={<RequireRole role="teacher" />}>
              <Route element={<Layout role="teacher" />}>
                <Route path="/teacher" element={<TeacherDashboard />} />
                <Route path="/teacher/attendance" element={<MyAttendance />} />
                <Route path="/teacher/scan" element={<ScanPage />} />
                <Route path="/teacher/leave" element={<TeacherLeave />} />
                <Route path="/teacher/notifications" element={<NotificationsPage />} />
                <Route path="/teacher/profile" element={<Profile />} />
                <Route path="/teacher/*" element={<Navigate to="/teacher" replace />} />
              </Route>
            </Route>

            <Route path="*" element={<RootRedirect />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}
