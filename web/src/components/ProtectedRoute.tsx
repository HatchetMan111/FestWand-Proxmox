import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api'
import { LogoMark } from './LogoMark'

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'loading' | 'authed' | 'guest'>('loading')
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    let active = true
    api<{ authenticated: boolean }>('/api/auth/me')
      .then((result) => {
        if (active) setState(result.authenticated ? 'authed' : 'guest')
      })
      .catch(() => {
        if (active) setState('guest')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const handleUnauthorized = () => {
      setState('guest')
      navigate('/admin/login', {
        replace: true,
        state: { from: location.pathname },
      })
    }
    window.addEventListener('fw:unauthorized', handleUnauthorized)
    return () => window.removeEventListener('fw:unauthorized', handleUnauthorized)
  }, [location.pathname, navigate])

  if (state === 'loading') {
    return (
      <div className="route-loading" role="status" aria-label="Wird geladen">
        <LogoMark size={46} />
        <span className="spinner" aria-hidden="true" />
      </div>
    )
  }
  if (state === 'guest') {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />
  }
  return <>{children}</>
}
