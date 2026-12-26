import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { WifiOff } from 'lucide-react'

export function useOnline(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  useEffect(() => {
    const handleOnline = () => setOnline(true)
    const handleOffline = () => setOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])
  return online
}

export function OfflineBanner() {
  const online = useOnline()
  const location = useLocation()
  if (online) return null
  if (location.pathname.startsWith('/wall/')) return null
  return (
    <div className="offline-banner" role="status">
      <WifiOff size={16} aria-hidden="true" />
      <span>Keine Verbindung – FestWand braucht den Server.</span>
    </div>
  )
}
