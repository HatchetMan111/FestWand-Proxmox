import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, Sparkles, TriangleAlert } from 'lucide-react'
import { api, errorMessage } from '../api'
import { Logo } from '../components/Logo'
import { LogoMark } from '../components/LogoMark'
import { useToast } from '../components/Toast'

export function AdminLoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const stateFrom = (location.state as { from?: string } | null)?.from
  const target = stateFrom && stateFrom.startsWith('/admin') ? stateFrom : '/admin'

  const [checking, setChecking] = useState(true)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    api<{ authenticated: boolean }>('/api/auth/me')
      .then((result) => {
        if (!active) return
        if (result.authenticated) navigate(target, { replace: true })
        else setChecking(false)
      })
      .catch(() => {
        if (active) setChecking(false)
      })
    return () => {
      active = false
    }
  }, [navigate, target])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!password) {
      setError('Bitte gib das Admin-Passwort ein.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api<{ ok: boolean }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password }),
      })
      toast('Angemeldet. Willkommen zurück!', 'success')
      navigate(target, { replace: true })
    } catch (err) {
      setError(errorMessage(err, 'Anmeldung fehlgeschlagen.'))
    } finally {
      setBusy(false)
    }
  }

  if (checking) {
    return (
      <div className="route-loading" role="status" aria-label="Wird geladen">
        <LogoMark size={46} />
        <span className="spinner" aria-hidden="true" />
      </div>
    )
  }

  return (
    <div className="login-page">
      <div className="login-shell">
        <aside className="login-aside">
          <Logo light />
          <div className="login-aside__copy">
            <p className="eyebrow eyebrow--light">Admin-Bereich</p>
            <h1>
              Deine Wand <em>wartet.</em>
            </h1>
            <p>Events anlegen, QR-Codes teilen und die Fotowand live im Blick behalten.</p>
          </div>
          <div className="login-aside__preview">
            <img src="/demo/lights.svg" alt="" aria-hidden="true" />
            <span className="login-aside__chip">
              <span className="dot dot--live" aria-hidden="true" /> Live-Vorschau
            </span>
            <p className="login-aside__quote">„Foto ist da – und alle drehen sich um.“</p>
          </div>
          <p className="login-aside__foot">Ein Passwort. Keine Konten. Keine Cloud.</p>
        </aside>

        <main className="login-main">
          <Link to="/" className="back-link login-back">
            <ArrowLeft size={16} aria-hidden="true" /> Zur Startseite
          </Link>
          <div className="login-form-wrap">
            <span className="login-badge" aria-hidden="true">
              <LockKeyhole size={20} />
            </span>
            <p className="eyebrow">Willkommen zurück</p>
            <h2>Admin-Login</h2>
            <p className="muted">
              Melde dich an, um Events zu verwalten und deine Wand zu starten.
            </p>
            <form onSubmit={handleSubmit} className="login-form" noValidate>
              <div className="field">
                <label htmlFor="admin-password">Admin-Passwort</label>
                <div className="password-wrap">
                  <input
                    id="admin-password"
                    className="input"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="current-password"
                    autoFocus
                    placeholder="Passwort aus der Installation"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'login-error' : undefined}
                  />
                  <button
                    type="button"
                    className="icon-btn password-toggle"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'}
                  >
                    {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  </button>
                </div>
              </div>
              {error && (
                <div id="login-error" className="form-error" role="alert">
                  <TriangleAlert size={16} aria-hidden="true" /> {error}
                </div>
              )}
              <button type="submit" className="btn btn--dark btn--lg login-submit" disabled={busy}>
                {busy ? (
                  <>
                    <span className="spinner spinner--light spinner--sm" aria-hidden="true" /> Wird geprüft …
                  </>
                ) : (
                  <>
                    Anmelden <ArrowRight size={18} aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
            <p className="login-hint">
              <Sparkles size={15} aria-hidden="true" /> Das Passwort steht in der
              Installations-Ausgabe und in <code>/etc/festwand/festwand.env</code>.
            </p>
          </div>
        </main>
      </div>
    </div>
  )
}
