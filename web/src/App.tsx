import { useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { OfflineBanner } from './components/OfflineBanner'
import { ProtectedRoute } from './components/ProtectedRoute'
import { ToastProvider } from './components/Toast'
import { AdminDashboard } from './pages/AdminDashboard'
import { AdminEventPage } from './pages/AdminEventPage'
import { AdminLayout } from './pages/AdminLayout'
import { AdminLoginPage } from './pages/AdminLoginPage'
import { GuestPage } from './pages/GuestPage'
import { LandingPage } from './pages/LandingPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { PosterPage } from './pages/PosterPage'
import { WallPage } from './pages/WallPage'

function ScrollToTop() {
  const location = useLocation()
  useEffect(() => {
    if (location.hash) return
    window.scrollTo(0, 0)
  }, [location.pathname, location.hash])
  return null
}

export default function App() {
  return (
    <ToastProvider>
      <ScrollToTop />
      <OfflineBanner />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route
          path="/admin"
          element={
            <ProtectedRoute>
              <AdminLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<AdminDashboard />} />
          <Route path="events/:eventId" element={<AdminEventPage />} />
        </Route>
        <Route path="/e/:slug" element={<GuestPage />} />
        <Route path="/wall/:slug" element={<WallPage />} />
        <Route path="/poster/:slug" element={<PosterPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </ToastProvider>
  )
}
