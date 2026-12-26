import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  CalendarDays,
  Clock,
  Images,
  Link2,
  MonitorPlay,
  Plus,
  QrCode,
  RefreshCw,
  Settings2,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import {
  api,
  copyText,
  dateParts,
  errorMessage,
  formatDate,
  formatDateShort,
  guestUrl,
  todayIso,
} from '../api'
import type { EventAdmin } from '../types'
import { EventQrModal } from '../components/EventQrModal'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'

export function AdminDashboard() {
  const toast = useToast()
  const [events, setEvents] = useState<EventAdmin[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [qrEvent, setQrEvent] = useState<EventAdmin | null>(null)

  const load = useCallback(async (silent = false) => {
    try {
      const result = await api<{ events: EventAdmin[] }>('/api/admin/events')
      setEvents(result.events)
      setLoadError(null)
    } catch (err) {
      if (!silent) setLoadError(errorMessage(err, 'Events konnten nicht geladen werden.'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load(true)
    }, 5000)
    const handleFocus = () => load(true)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') load(true)
    }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [load])

  async function copyGuestLink(event: EventAdmin) {
    const ok = await copyText(guestUrl(event.slug))
    toast(
      ok ? 'Gäste-Link kopiert.' : 'Kopieren nicht möglich – bitte im QR-Dialog markieren.',
      ok ? 'success' : 'error',
    )
  }

  const totalPhotos = events.reduce((sum, event) => sum + event.photo_count, 0)
  const totalPending = events.reduce((sum, event) => sum + event.pending_count, 0)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>Deine Events</h1>
          <p className="page-sub">
            Lege ein Event an, teile den QR-Code – und die Wand füllt sich von selbst.
          </p>
        </div>
        <button type="button" className="btn btn--dark btn--lg" onClick={() => setCreateOpen(true)}>
          <Plus size={19} aria-hidden="true" />
          Neues Event
        </button>
      </header>

      {events.length > 0 && (
        <div className="stat-strip" aria-label="Übersicht">
          <span>
            <strong>{events.length}</strong> {events.length === 1 ? 'Event' : 'Events'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong>{totalPhotos}</strong> {totalPhotos === 1 ? 'Foto' : 'Fotos'}
          </span>
          {totalPending > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="stat-strip__pending">
                <Clock size={15} aria-hidden="true" />
                <strong>{totalPending}</strong> {totalPending === 1 ? 'wartet' : 'warten'} auf Freigabe
              </span>
            </>
          )}
        </div>
      )}

      {loading ? (
        <div className="event-grid" aria-label="Wird geladen">
          {[0, 1, 2].map((item) => (
            <div className="event-card event-card--skeleton" key={item}>
              <div className="skeleton skeleton--cover" />
              <div className="event-card__body">
                <div className="skeleton skeleton--line" />
                <div className="skeleton skeleton--line skeleton--short" />
                <div className="skeleton skeleton--button" />
              </div>
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div className="state-card" role="alert">
          <span className="state-card__icon state-card__icon--error">
            <TriangleAlert size={24} aria-hidden="true" />
          </span>
          <h2>Events konnten nicht geladen werden</h2>
          <p>{loadError}</p>
          <button type="button" className="btn btn--dark" onClick={() => load()}>
            <RefreshCw size={16} aria-hidden="true" /> Erneut versuchen
          </button>
        </div>
      ) : events.length === 0 ? (
        <div className="empty-events">
          <div className="empty-events__art" aria-hidden="true">
            <div className="empty-photo empty-photo--back">
              <img src="/demo/lights.svg" alt="" />
            </div>
            <div className="empty-photo empty-photo--mid">
              <img src="/demo/table.svg" alt="" />
            </div>
            <div className="empty-photo empty-photo--front">
              <img src="/demo/sunset.svg" alt="" />
              <span className="live-pill live-pill--sm">
                <span className="dot dot--live" /> LIVE
              </span>
            </div>
          </div>
          <p className="eyebrow">Der erste Schritt</p>
          <h2>Noch kein Event angelegt</h2>
          <p className="empty-events__text">
            Ein Event dauert keine Minute: Name und Datum eingeben, QR-Code teilen, Wand öffnen.
            Gäste brauchen weder App noch Konto.
          </p>
          <div className="empty-events__steps">
            <span>
              <Sparkles size={15} aria-hidden="true" /> Event anlegen
            </span>
            <ArrowRight size={14} aria-hidden="true" />
            <span>
              <QrCode size={15} aria-hidden="true" /> QR teilen
            </span>
            <ArrowRight size={14} aria-hidden="true" />
            <span>
              <MonitorPlay size={15} aria-hidden="true" /> Wand öffnen
            </span>
          </div>
          <button type="button" className="btn btn--dark btn--lg" onClick={() => setCreateOpen(true)}>
            <Plus size={19} aria-hidden="true" /> Erstes Event anlegen
          </button>
        </div>
      ) : (
        <div className="event-grid">
          {events.map((event) => (
            <EventCard
              key={event.id}
              event={event}
              onCopy={() => copyGuestLink(event)}
              onQr={() => setQrEvent(event)}
            />
          ))}
        </div>
      )}

      {createOpen && <CreateEventModal onClose={() => setCreateOpen(false)} />}
      {qrEvent && <EventQrModal event={qrEvent} onClose={() => setQrEvent(null)} />}
      {!loading && !loadError && events.length > 0 && (
        <p className="admin-footnote">
          Tipp: Öffne die Wand auf dem TV in einem neuen Tab und drücke <kbd>F</kbd> für Vollbild.
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {loading ? 'Events werden geladen' : `${events.length} Events geladen`}
      </span>
    </div>
  )
}

function EventCard({
  event,
  onCopy,
  onQr,
}: {
  event: EventAdmin
  onCopy: () => void
  onQr: () => void
}) {
  const parts = dateParts(event.event_date)
  const coverClass = `event-cover event-cover--${((event.id - 1) % 5) + 1}`
  return (
    <article className="event-card">
      <div className={coverClass}>
        {event.cover_url ? (
          <img className="event-cover__img" src={event.cover_url} alt="" loading="lazy" />
        ) : (
          <div className="event-cover__art" aria-hidden="true">
            <span className="event-cover__ring event-cover__ring--one" />
            <span className="event-cover__ring event-cover__ring--two" />
            <div className="event-cover__date">
              <strong>{parts.day}</strong>
              <span>{parts.month}</span>
            </div>
          </div>
        )}
        <div className="event-cover__shade" aria-hidden="true" />
        <div className="event-cover__pills">
          {event.uploads_paused ? (
            <span className="pill pill--paused">Pausiert</span>
          ) : event.photo_count > 0 ? (
            <span className="pill pill--live">
              <span className="dot dot--live" aria-hidden="true" /> Live
            </span>
          ) : (
            <span className="pill pill--ready">Bereit</span>
          )}
          {!event.auto_approve && <span className="pill pill--moderation">Freigabe nötig</span>}
        </div>
        <span className="event-cover__date-chip">
          <CalendarDays size={14} aria-hidden="true" />
          {formatDateShort(event.event_date)}
        </span>
      </div>

      <div className="event-card__body">
        <Link to={`/admin/events/${event.id}`} className="event-card__title">
          {event.title}
        </Link>
        <p className="event-card__meta">{formatDate(event.event_date)}</p>
        <div className="event-card__counts">
          <span>
            <Images size={15} aria-hidden="true" />
            {event.approved_count} {event.approved_count === 1 ? 'Foto' : 'Fotos'}
          </span>
          {event.pending_count > 0 && (
            <span className="count-pending">
              <Clock size={15} aria-hidden="true" />
              {event.pending_count} offen
            </span>
          )}
        </div>
        <div className="event-card__actions">
          <a
            className="btn btn--dark btn--sm event-card__wall"
            href={`/wall/${event.slug}`}
            target="_blank"
            rel="noreferrer"
          >
            <MonitorPlay size={16} aria-hidden="true" />
            Wand öffnen
          </a>
          <button
            type="button"
            className="icon-btn"
            onClick={onCopy}
            aria-label="Gäste-Link kopieren"
            title="Gäste-Link kopieren"
          >
            <Link2 size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onQr}
            aria-label="QR-Code und Poster anzeigen"
            title="QR-Code & Poster"
          >
            <QrCode size={18} aria-hidden="true" />
          </button>
          <Link
            to={`/admin/events/${event.id}`}
            className="icon-btn"
            aria-label="Event verwalten"
            title="Event verwalten"
          >
            <Settings2 size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  )
}

function CreateEventModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(todayIso())
  const [autoApprove, setAutoApprove] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!title.trim()) {
      setError('Bitte gib einen Event-Namen ein.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await api<{ event: EventAdmin }>('/api/admin/events', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), event_date: date, auto_approve: autoApprove }),
      })
      toast('Event angelegt. Jetzt QR-Code teilen!', 'success')
      onClose()
      navigate(`/admin/events/${result.event.id}`)
    } catch (err) {
      setError(errorMessage(err, 'Event konnte nicht angelegt werden.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      eyebrow="Neues Event"
      title="Wofür sammeln wir Fotos?"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" form="create-event-form" className="btn btn--dark" disabled={busy}>
            {busy ? (
              <>
                <span className="spinner spinner--light spinner--sm" aria-hidden="true" /> Wird
                angelegt …
              </>
            ) : (
              <>
                Event anlegen <ArrowRight size={17} aria-hidden="true" />
              </>
            )}
          </button>
        </>
      }
    >
      <form id="create-event-form" className="form-stack" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="event-title">Event-Name</label>
          <input
            id="event-title"
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="z. B. Sommerfest im Hof"
            maxLength={80}
            autoFocus
            required
          />
          <p className="field-hint">Erscheint auf der Wand und auf dem Poster.</p>
        </div>
        <div className="field">
          <label htmlFor="event-date">Datum</label>
          <input
            id="event-date"
            type="date"
            className="input"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            required
          />
        </div>
        <div className="toggle-row">
          <div>
            <strong>Fotos automatisch freigeben</strong>
            <p>Aus: Neue Fotos warten im Admin-Bereich auf dein Okay, bevor sie an der Wand erscheinen.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoApprove}
            aria-label="Fotos automatisch freigeben"
            className={`switch${autoApprove ? ' is-on' : ''}`}
            onClick={() => setAutoApprove((value) => !value)}
          >
            <span />
          </button>
        </div>
        {error && (
          <div className="form-error" role="alert">
            <TriangleAlert size={16} aria-hidden="true" /> {error}
          </div>
        )}
      </form>
    </Modal>
  )
}
