import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  ImageOff,
  Maximize,
  Minimize,
  Pause,
  Play,
  QrCode as QrIcon,
  RefreshCw,
  WifiOff,
} from 'lucide-react'
import {
  ApiError,
  api,
  errorMessage,
  formatDate,
  guestUrl,
  subscribeEvent,
  type StreamStatus,
} from '../api'
import type { EventPublic, EventPublicMeta, PhotoPublic } from '../types'
import { LogoMark } from '../components/LogoMark'
import { QrCanvas } from '../components/QrCanvas'
import { useOnline } from '../components/OfflineBanner'

interface WakeLockLike {
  release: () => Promise<void>
}

function displayLink(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname}`
  } catch {
    return url
  }
}

export function WallPage() {
  const { slug = '' } = useParams()
  const online = useOnline()

  const [event, setEvent] = useState<EventPublicMeta | null>(null)
  const [photos, setPhotos] = useState<PhotoPublic[]>([])
  const [currentId, setCurrentId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [ended, setEnded] = useState(false)
  const [paused, setPaused] = useState(false)
  const [imageFailedId, setImageFailedId] = useState<number | null>(null)
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('connecting')
  const [controlsVisible, setControlsVisible] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showQr, setShowQr] = useState(() => {
    return new URLSearchParams(window.location.search).get('qr') !== '0'
  })

  const intervalOverride = useMemo(() => {
    const raw = new URLSearchParams(window.location.search).get('interval')
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) && value >= 3 && value <= 60 ? value : null
  }, [])

  const photosRef = useRef<PhotoPublic[]>([])
  const currentIdRef = useRef<number | null>(null)
  const pausedRef = useRef(false)
  const hideTimer = useRef<number | null>(null)

  useEffect(() => {
    pausedRef.current = paused
  }, [paused])

  const setCurrent = useCallback((id: number | null) => {
    currentIdRef.current = id
    setCurrentId(id)
  }, [])

  const goRelative = useCallback(
    (delta: number) => {
      const list = photosRef.current
      if (list.length === 0) return
      const index = list.findIndex((photo) => photo.id === currentIdRef.current)
      const nextIndex = index === -1 ? 0 : (index + delta + list.length) % list.length
      const next = list[nextIndex]
      if (next) setCurrent(next.id)
    },
    [setCurrent],
  )

  const load = useCallback(
    async (silent = false) => {
      try {
        const response = await api<EventPublic>(
          `/api/public/events/${encodeURIComponent(slug)}`,
        )
        setEvent({
          slug: response.slug,
          title: response.title,
          event_date: response.event_date,
          auto_approve: response.auto_approve,
          uploads_paused: response.uploads_paused,
          slideshow_seconds: response.slideshow_seconds,
        })
        setEnded(false)
        setNotFound(false)
        setLoadError(null)
        const list = response.photos
        photosRef.current = list
        setPhotos(list)
        const previous = currentIdRef.current
        const nextCurrent =
          previous !== null && list.some((photo) => photo.id === previous)
            ? previous
            : list.length > 0
              ? list[list.length - 1].id
              : null
        setCurrent(nextCurrent)
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          if (silent) setEnded(true)
          else setNotFound(true)
        } else if (!silent) {
          setLoadError(errorMessage(err, 'Keine Verbindung zur Wand.'))
        }
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [setCurrent, slug],
  )

  useEffect(() => {
    setLoading(true)
    setEvent(null)
    setPhotos([])
    photosRef.current = []
    setCurrent(null)
    setNotFound(false)
    setLoadError(null)
    setEnded(false)
    setPaused(false)
    setImageFailedId(null)
    load()
  }, [load, setCurrent])

  useEffect(() => {
    if (!slug || ended) return
    let connectedOnce = false
    return subscribeEvent(
      slug,
      (streamEvent) => {
        if (streamEvent.type === 'event_deleted') {
          setEnded(true)
          return
        }
        if (streamEvent.type === 'event_updated') {
          setEvent(streamEvent.event)
          return
        }
        if (streamEvent.type === 'photo_added') {
          const incoming = streamEvent.photo
          if (photosRef.current.some((photo) => photo.id === incoming.id)) return
          const next = [...photosRef.current, incoming].sort(
            (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
          )
          photosRef.current = next
          setPhotos(next)
          if (!pausedRef.current || currentIdRef.current === null) {
            setCurrent(incoming.id)
          }
          return
        }
        if (streamEvent.type === 'photo_removed') {
          const previous = photosRef.current
          const index = previous.findIndex((photo) => photo.id === streamEvent.photo_id)
          if (index === -1) return
          const next = previous.filter((photo) => photo.id !== streamEvent.photo_id)
          photosRef.current = next
          setPhotos(next)
          if (currentIdRef.current === streamEvent.photo_id) {
            const replacement = next.length > 0 ? next[Math.min(index, next.length - 1)] : null
            setCurrent(replacement ? replacement.id : null)
          }
        }
      },
      (status) => {
        if (status !== 'closed') setStreamStatus(status)
        if (status === 'connected') {
          if (connectedOnce) load(true)
          connectedOnce = true
        } else if (status === 'reconnecting') {
          // Event könnte während der Trennung gelöscht worden sein: leise
          // nachfragen; bei 404 wird die Wand auf „beendet“ umgeschaltet.
          load(true)
        }
      },
    )
  }, [ended, load, setCurrent, slug])

  const slideSeconds = intervalOverride ?? event?.slideshow_seconds ?? 7

  useEffect(() => {
    if (paused || currentId === null || photos.length < 2) return
    const timer = window.setTimeout(() => {
      const list = photosRef.current
      if (list.length < 2) return
      const index = list.findIndex((photo) => photo.id === currentIdRef.current)
      const next = list[(index + 1 + list.length) % list.length]
      if (next) setCurrent(next.id)
    }, slideSeconds * 1000)
    return () => window.clearTimeout(timer)
  }, [currentId, photos.length, paused, setCurrent, slideSeconds])

  useEffect(() => {
    if (!currentId || photos.length < 2) return
    const index = photos.findIndex((photo) => photo.id === currentId)
    if (index === -1) return
    const next = photos[(index + 1) % photos.length]
    if (next && next.id !== currentId) {
      const preload = new Image()
      preload.src = next.full_url
    }
  }, [currentId, photos])

  const bumpControls = useCallback(() => {
    setControlsVisible(true)
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setControlsVisible(false), 4000)
  }, [])

  useEffect(() => {
    bumpControls()
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current)
    }
  }, [bumpControls])

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      // Vollbild nicht erlaubt – Tastatur/F11 bleibt als Fallback.
    }
  }, [])

  useEffect(() => {
    const handle = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', handle)
    return () => document.removeEventListener('fullscreenchange', handle)
  }, [])

  useEffect(() => {
    if (currentId === null || imageFailedId !== currentId || photos.length < 2) return
    const timer = window.setTimeout(() => goRelative(1), 2500)
    return () => window.clearTimeout(timer)
  }, [currentId, goRelative, imageFailedId, photos.length])

  useEffect(() => {
    const onKey = (keyboardEvent: KeyboardEvent) => {
      const target = keyboardEvent.target as HTMLElement | null
      const tag = target?.tagName ?? ''
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || target?.isContentEditable) return
      // Fokussierter Button/Link: Leertaste soll nur den nativen Klick auslösen,
      // nicht zusätzlich unsere globale Pause/Play-Umschaltung.
      if (keyboardEvent.code === 'Space' && (tag === 'BUTTON' || tag === 'A')) return
      if (keyboardEvent.code === 'Space') {
        keyboardEvent.preventDefault()
        setPaused((value) => !value)
        bumpControls()
      } else if (keyboardEvent.key === 'ArrowRight') {
        keyboardEvent.preventDefault()
        goRelative(1)
        bumpControls()
      } else if (keyboardEvent.key === 'ArrowLeft') {
        keyboardEvent.preventDefault()
        goRelative(-1)
        bumpControls()
      } else if (keyboardEvent.key.toLowerCase() === 'f') {
        keyboardEvent.preventDefault()
        void toggleFullscreen()
      } else if (keyboardEvent.key.toLowerCase() === 'q') {
        keyboardEvent.preventDefault()
        setShowQr((value) => !value)
        bumpControls()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bumpControls, goRelative, toggleFullscreen])

  // Bildschirm wach halten, solange die Wand offen ist (wo der Browser es erlaubt).
  useEffect(() => {
    let lock: WakeLockLike | null = null
    let disposed = false
    const request = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockLike> }
        }
        if (!nav.wakeLock || document.visibilityState !== 'visible') return
        const acquired = await nav.wakeLock.request('screen')
        if (disposed) {
          await acquired.release().catch(() => undefined)
          return
        }
        lock = acquired
      } catch {
        // Wake Lock ist optional.
      }
    }
    void request()
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void request()
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', handleVisibility)
      void lock?.release().catch(() => undefined)
    }
  }, [])

  if (loading) {
    return (
      <WallState>
        <span className="spinner spinner--light" aria-hidden="true" />
        <p>Wand wird vorbereitet …</p>
      </WallState>
    )
  }

  if (notFound) {
    return (
      <WallState>
        <p className="wall-state__eyebrow">FestWand</p>
        <h1>Event nicht gefunden</h1>
        <p>Der Link ist ungültig oder die Fotowand wurde gelöscht.</p>
        <Link to="/" className="btn btn--light">
          Zur Startseite
        </Link>
      </WallState>
    )
  }

  if (ended) {
    return (
      <WallState>
        <p className="wall-state__eyebrow">FestWand</p>
        <h1>Event beendet</h1>
        <p>Diese Fotowand wurde geschlossen. Danke fürs Mitfeiern!</p>
        <Link to="/" className="btn btn--light">
          Zur Startseite
        </Link>
      </WallState>
    )
  }

  if (loadError || !event) {
    return (
      <WallState>
        <span className="wall-state__icon" aria-hidden="true">
          <WifiOff size={28} />
        </span>
        <h1>Keine Verbindung</h1>
        <p>{loadError ?? 'Die Wand konnte den Server nicht erreichen.'}</p>
        <button
          type="button"
          className="btn btn--light"
          onClick={() => {
            setLoading(true)
            setLoadError(null)
            load()
          }}
        >
          <RefreshCw size={16} aria-hidden="true" /> Erneut versuchen
        </button>
      </WallState>
    )
  }

  const currentPhoto = currentId !== null ? photos.find((photo) => photo.id === currentId) ?? null : null
  const guest = guestUrl(event.slug)
  const index = currentPhoto ? photos.findIndex((photo) => photo.id === currentPhoto.id) + 1 : 0
  const reconnecting = streamStatus === 'reconnecting' || streamStatus === 'connecting'
  const statusLabel = !online ? 'OFFLINE' : reconnecting ? 'VERBINDUNG …' : 'LIVE'
  const statusHealthy = online && !reconnecting

  return (
    <div
      className={`wall${controlsVisible || paused ? '' : ' wall--quiet'}`}
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
      onClick={bumpControls}
    >
      <header className="wall-top">
        <div className="wall-brand">
          <LogoMark size={40} />
          {currentPhoto ? (
            <div>
              <strong>{event.title}</strong>
              <span>{formatDate(event.event_date)}</span>
            </div>
          ) : (
            <div>
              <strong>FestWand</strong>
              <span>Live-Fotowand</span>
            </div>
          )}
        </div>
        <div className="wall-status">
          {event.uploads_paused && (
            <span className="wall-chip">
              <Pause size={14} aria-hidden="true" /> Uploads pausiert
            </span>
          )}
          {paused && (
            <span className="wall-chip wall-chip--warn">
              <Pause size={14} aria-hidden="true" /> Slideshow pausiert
            </span>
          )}
          <span
            className={`wall-status__pill${statusHealthy ? '' : ' wall-status__pill--warn'}`}
            role="status"
            aria-live="polite"
          >
            <span
              className={statusHealthy ? 'dot dot--live' : 'dot dot--warn'}
              aria-hidden="true"
            />
            {statusLabel}
          </span>
          {currentPhoto && (
            <span className="wall-counter">
              {index} / {photos.length}
            </span>
          )}
        </div>
      </header>

      {currentPhoto ? (
        <div
          className="wall-slide"
          key={currentPhoto.id}
          style={{ '--slide-duration': slideSeconds } as CSSProperties}
        >
          <div
            className="wall-backdrop"
            style={{ backgroundImage: `url("${currentPhoto.full_url}")` }}
            aria-hidden="true"
          />
          <div className="wall-shade" aria-hidden="true" />
          <div className="wall-stage">
            {imageFailedId === currentPhoto.id ? (
              <div className="wall-photo-missing" role="status">
                <ImageOff size={46} aria-hidden="true" />
                <span>Foto konnte nicht geladen werden.</span>
              </div>
            ) : (
              <img
                className="wall-photo"
                src={currentPhoto.full_url}
                alt={currentPhoto.caption ? `Foto: ${currentPhoto.caption}` : 'Foto vom Fest'}
                draggable={false}
                onError={() => setImageFailedId(currentPhoto.id)}
              />
            )}
          </div>
          {(currentPhoto.caption || currentPhoto.guest_name) && (
            <div className="wall-caption">
              {currentPhoto.caption && <p>„{currentPhoto.caption}“</p>}
              {currentPhoto.guest_name && <span>von {currentPhoto.guest_name}</span>}
            </div>
          )}
        </div>
      ) : (
        <div className="wall-idle">
          <div className="wall-idle__orbs" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="wall-idle__content">
            <p className="wall-idle__eyebrow">Live-Fotowand</p>
            <h1>{event.title}</h1>
            <p className="wall-idle__date">{formatDate(event.event_date)}</p>
            <p className="wall-idle__cta">
              {event.uploads_paused
                ? 'Die Uploads sind gerade pausiert.'
                : 'Mach das erste Foto – scanne den Code.'}
            </p>
            {showQr ? (
              <div className="wall-idle__qr">
                <QrCanvas value={guest} size={200} label={`QR-Code zum Foto-Upload für ${event.title}`} />
                <div>
                  <strong>Scannen &amp; mitmachen</strong>
                  <span>{displayLink(guest)}</span>
                </div>
              </div>
            ) : (
              <p className="wall-shortlink">{displayLink(guest)}</p>
            )}
            <div className="wall-steps" aria-hidden="true">
              <span>
                <b>1</b> Scannen
              </span>
              <span>
                <b>2</b> Foto wählen
              </span>
              <span>
                <b>3</b> An der Wand sehen
              </span>
            </div>
          </div>
        </div>
      )}

      {currentPhoto && showQr && (
        <aside className="wall-qr" aria-label="QR-Code zum Mitmachen">
          <QrCanvas value={guest} size={196} label={`QR-Code zum Foto-Upload für ${event.title}`} />
          <strong>Scannen &amp; mitmachen</strong>
          <span>{displayLink(guest)}</span>
        </aside>
      )}

      <div
        className={`wall-controls${controlsVisible || paused ? ' is-visible' : ''}`}
        onMouseEnter={bumpControls}
      >
        <button
          type="button"
          className="wall-ctl"
          onClick={(clickEvent) => {
            clickEvent.stopPropagation()
            goRelative(-1)
            bumpControls()
          }}
          aria-label="Vorheriges Foto"
          title="Vorheriges Foto"
          disabled={photos.length === 0}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="wall-ctl wall-ctl--main"
          onClick={(clickEvent) => {
            clickEvent.stopPropagation()
            setPaused((value) => !value)
            bumpControls()
          }}
          aria-label={paused ? 'Slideshow fortsetzen' : 'Slideshow pausieren'}
          title={paused ? 'Weiter (Leertaste)' : 'Pause (Leertaste)'}
        >
          {paused ? <Play size={20} aria-hidden="true" /> : <Pause size={20} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="wall-ctl"
          onClick={(clickEvent) => {
            clickEvent.stopPropagation()
            goRelative(1)
            bumpControls()
          }}
          aria-label="Nächstes Foto"
          title="Nächstes Foto"
          disabled={photos.length === 0}
        >
          <ChevronRight size={20} aria-hidden="true" />
        </button>
        <span className="wall-ctl__sep" aria-hidden="true" />
        <button
          type="button"
          className={`wall-ctl${showQr ? '' : ' is-off'}`}
          onClick={(clickEvent) => {
            clickEvent.stopPropagation()
            setShowQr((value) => !value)
            bumpControls()
          }}
          aria-label={showQr ? 'QR-Code ausblenden' : 'QR-Code einblenden'}
          title="QR-Code (Q)"
        >
          <QrIcon size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="wall-ctl"
          onClick={(clickEvent) => {
            clickEvent.stopPropagation()
            void toggleFullscreen()
            bumpControls()
          }}
          aria-label={isFullscreen ? 'Vollbild beenden' : 'Vollbild starten'}
          title="Vollbild (F)"
        >
          {isFullscreen ? (
            <Minimize size={20} aria-hidden="true" />
          ) : (
            <Maximize size={20} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  )
}

function WallState({ children }: { children: ReactNode }) {
  return (
    <div className="wall wall--state">
      <div className="wall-state">
        <LogoMark size={60} />
        {children}
      </div>
    </div>
  )
}
