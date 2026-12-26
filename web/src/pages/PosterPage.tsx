import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Printer, RefreshCw } from 'lucide-react'
import { ApiError, api, errorMessage, formatDate, guestUrl } from '../api'
import type { EventPublicMeta } from '../types'
import { LogoMark } from '../components/LogoMark'
import { QrCanvas } from '../components/QrCanvas'

export function PosterPage() {
  const { slug = '' } = useParams()
  const navigate = useNavigate()
  const [event, setEvent] = useState<EventPublicMeta | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await api<EventPublicMeta>(`/api/public/events/${encodeURIComponent(slug)}`)
      setEvent({
        slug: response.slug,
        title: response.title,
        event_date: response.event_date,
        auto_approve: response.auto_approve,
        uploads_paused: response.uploads_paused,
        slideshow_seconds: response.slideshow_seconds,
      })
      setNotFound(false)
      setLoadError(null)
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true)
      else setLoadError(errorMessage(err, 'Poster konnte nicht geladen werden.'))
    } finally {
      setLoading(false)
    }
  }, [slug])

  useEffect(() => {
    setLoading(true)
    setEvent(null)
    setNotFound(false)
    setLoadError(null)
    load()
  }, [load])

  if (loading) {
    return (
      <div className="poster-page">
        <div className="route-loading" role="status" aria-label="Wird geladen">
          <LogoMark size={46} />
          <span className="spinner" aria-hidden="true" />
        </div>
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="poster-page">
        <div className="state-card">
          <h2>Poster nicht gefunden</h2>
          <p>Das Event existiert nicht oder wurde gelöscht.</p>
          <Link to="/" className="btn btn--dark">
            Zur Startseite
          </Link>
        </div>
      </div>
    )
  }

  if (loadError || !event) {
    return (
      <div className="poster-page">
        <div className="state-card" role="alert">
          <h2>Poster konnte nicht geladen werden</h2>
          <p>{loadError ?? 'Unbekannter Fehler.'}</p>
          <button
            type="button"
            className="btn btn--dark"
            onClick={() => {
              setLoading(true)
              setLoadError(null)
              load()
            }}
          >
            <RefreshCw size={16} aria-hidden="true" /> Erneut versuchen
          </button>
        </div>
      </div>
    )
  }

  const guest = guestUrl(event.slug)
  const displayUrl = guest.replace(/^https?:\/\//, '')

  return (
    <div className="poster-page">
      <div className="poster-toolbar no-print">
        <button type="button" className="btn btn--ghost" onClick={() => navigate(-1)}>
          <ArrowLeft size={16} aria-hidden="true" /> Zurück
        </button>
        <button type="button" className="btn btn--dark" onClick={() => window.print()}>
          <Printer size={17} aria-hidden="true" /> Drucken / als PDF speichern
        </button>
      </div>

      <article className="poster">
        <header className="poster__brand">
          <LogoMark size={46} />
          <div>
            <strong>FestWand</strong>
            <span>Fotos vom Fest</span>
          </div>
        </header>

        <div className="poster__main">
          <p className="poster__eyebrow">Du bist eingeladen</p>
          <h1>{event.title}</h1>
          <p className="poster__date">{formatDate(event.event_date)}</p>
          <div className="poster__rule" aria-hidden="true" />

          <div className="poster__qr-wrap">
            <div className="poster__qr">
              <QrCanvas value={guest} size={300} label={`QR-Code zum Foto-Upload für ${event.title}`} />
            </div>
            <p className="poster__qr-title">Scannen &amp; Foto hochladen</p>
            <p className="poster__qr-sub">Kein Download. Kein Konto. Einfach knipsen.</p>
          </div>

          <div className="poster__steps">
            <div>
              <b>1</b>
              <span>QR-Code scannen</span>
            </div>
            <div>
              <b>2</b>
              <span>Foto wählen</span>
            </div>
            <div>
              <b>3</b>
              <span>An der Wand sehen</span>
            </div>
          </div>
        </div>

        <footer className="poster__foot">
          <span>{displayUrl}</span>
          <span>Live auf der Fotowand</span>
        </footer>
      </article>
    </div>
  )
}
