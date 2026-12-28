import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api.js'
import { homeFor, useAuth } from '../auth.jsx'
import { Field, useToast } from '../components/ui.jsx'

export function Login() {
  const { user, ready, signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const [form, setForm] = useState({ organization_code: '', email: '', password: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))

  if (ready && user) return <Navigate to={homeFor(user)} replace />

  const submit = async e => {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      const data = await api('/auth/login', {
        method: 'POST', noAuth: true,
        body: { organization_code: form.organization_code.trim(), email: form.email.trim(), password: form.password },
      })
      signIn(data)
      toast(`Welcome back, ${data.user?.full_name || ''}`.trim())
      const dest = location.state?.from
      navigate(dest && dest.startsWith(homeFor(data.user)) ? dest : homeFor(data.user), { replace: true })
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  const fillDemo = (email, password) => setForm({ organization_code: 'SCH-1024', email, password })

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">✓</span>
          <h1>CodaSaaS</h1>
          <p className="muted">Sign in to your school workspace</p>
        </div>
        {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>{error}</div>}
        <form className="form-stack" onSubmit={submit}>
          <Field label="Organization ID" required hint="The code given to your school, e.g. SCH-1024">
            <input value={form.organization_code} onChange={set('organization_code')} placeholder="SCH-0000" autoComplete="organization" required />
          </Field>
          <Field label="Email" required>
            <input type="email" value={form.email} onChange={set('email')} placeholder="you@school.edu" autoComplete="email" required />
          </Field>
          <Field label="Password" required>
            <input type="password" value={form.password} onChange={set('password')} placeholder="Your password" autoComplete="current-password" required />
          </Field>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>

        <div className="demo-box">
          <strong>Demo accounts</strong> — tap to fill:
          <div className="demo-row">
            <span>Admin: <code>SCH-1024</code> · <code>admin@greenvalley.edu</code> · <code>Admin@123</code></span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => fillDemo('admin@greenvalley.edu', 'Admin@123')}>Use</button>
          </div>
          <div className="demo-row">
            <span>Teacher: <code>SCH-1024</code> · <code>teacher1@greenvalley.edu</code> · <code>Teacher@123</code></span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => fillDemo('teacher1@greenvalley.edu', 'Teacher@123')}>Use</button>
          </div>
        </div>

        <p className="auth-foot">New school? <Link to="/register-school">Register your school</Link></p>
      </div>
    </div>
  )
}

export function RegisterSchool() {
  const { signIn } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const [form, setForm] = useState({ school_name: '', admin_name: '', admin_email: '', admin_password: '', confirm: '', phone: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [created, setCreated] = useState(null)
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))

  const submit = async e => {
    e.preventDefault(); setError(null)
    if (form.admin_password !== form.confirm) { setError('Passwords do not match.'); return }
    setBusy(true)
    try {
      const data = await api('/organizations/register', {
        method: 'POST', noAuth: true,
        body: {
          school_name: form.school_name.trim(),
          admin_name: form.admin_name.trim(),
          admin_email: form.admin_email.trim(),
          admin_password: form.admin_password,
          ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
        },
      })
      signIn(data)
      setCreated(data)
      toast('Your school has been registered.')
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  if (created) {
    const code = created.organization?.code || created.user?.organization_code
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <div className="auth-brand">
            <span className="brand-mark" aria-hidden="true">✓</span>
            <h1>{created.organization?.name || form.school_name} is ready</h1>
            <p className="muted">Share this Organization ID with your teachers — they need it to sign in.</p>
          </div>
          <div className="org-id-box">
            <div className="muted small">YOUR ORGANIZATION ID</div>
            <div className="org-id">{code || '—'}</div>
            {code && (
              <button className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(code); toast('Organization ID copied.') }}>
                Copy ID
              </button>
            )}
          </div>
          <button className="btn btn-primary btn-block" onClick={() => navigate('/admin', { replace: true })}>
            Go to admin dashboard
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card wide">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">✓</span>
          <h1>Register your school</h1>
          <p className="muted">Create your organization and super admin account</p>
        </div>
        {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>{error}</div>}
        <form className="form-stack" onSubmit={submit}>
          <Field label="School name" required>
            <input value={form.school_name} onChange={set('school_name')} placeholder="Green Valley School" required />
          </Field>
          <div className="form-grid">
            <Field label="Admin full name" required>
              <input value={form.admin_name} onChange={set('admin_name')} autoComplete="name" required />
            </Field>
            <Field label="Phone (optional)">
              <input value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="+92 …" />
            </Field>
          </div>
          <Field label="Admin email" required>
            <input type="email" value={form.admin_email} onChange={set('admin_email')} autoComplete="email" required />
          </Field>
          <div className="form-grid">
            <Field label="Password" required>
              <input type="password" value={form.admin_password} onChange={set('admin_password')} autoComplete="new-password" required minLength={6} />
            </Field>
            <Field label="Confirm password" required>
              <input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" required />
            </Field>
          </div>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating…' : 'Create school account'}</button>
        </form>
        <p className="auth-foot">Already registered? <Link to="/login">Sign in</Link></p>
      </div>
    </div>
  )
}
