import { useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { Images, LogOut, MonitorPlay } from 'lucide-react'
import { api } from '../api'
import { Logo } from '../components/Logo'
import { useToast } from '../components/Toast'

export function AdminLayout() {
  const navigate = useNavigate()
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  async function handleLogout() {
    if (busy) return
    setBusy(true)
    try {
      await api<{ ok: boolean }>('/api/auth/logout', { method: 'POST' })
      toast('Abgemeldet.')
      navigate('/admin/login', { replace: true })
    } catch {
      // Cookie ist HttpOnly – ohne Serverantwort bleibt die Session bestehen.
      toast('Abmelden fehlgeschlagen – bitte erneut versuchen.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="admin-shell">
      <aside className="admin-side">
        <div>
          <Logo light to="/admin" />
          <p className="admin-side__tag">Foto-Wand für Events</p>
        </div>

        <nav className="admin-side__nav" aria-label="Admin-Navigation">
          <NavLink
            to="/admin"
            end
            className={({ isActive }) => `admin-nav-item${isActive ? ' is-active' : ''}`}
          >
            <Images size={18} aria-hidden="true" />
            Events
          </NavLink>
        </nav>

        <div className="admin-side__tip">
          <span className="admin-side__tip-icon" aria-hidden="true">
            <MonitorPlay size={18} />
          </span>
          <strong>TV &amp; Beamer</strong>
          <p>
            Wand-Link im Browser öffnen und <kbd>F</kbd> für Vollbild drücken.
          </p>
        </div>

        <button type="button" className="admin-logout" onClick={handleLogout} disabled={busy}>
          <LogOut size={17} aria-hidden="true" />
          {busy ? 'Wird abgemeldet …' : 'Abmelden'}
        </button>
      </aside>

      <header className="admin-mobilebar">
        <Logo light to="/admin" />
        <button
          type="button"
          className="icon-btn icon-btn--light"
          onClick={handleLogout}
          aria-label="Abmelden"
          disabled={busy}
        >
          <LogOut size={18} aria-hidden="true" />
        </button>
      </header>

      <main className="admin-main">
        <Outlet />
      </main>
    </div>
  )
}
