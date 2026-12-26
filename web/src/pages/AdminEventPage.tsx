import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarDays,
  Check,
  Clock,
  Download,
  Images,
  Link2,
  MonitorPlay,
  PauseCircle,
  QrCode,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import {
  ApiError,
  api,
  copyText,
  errorMessage,
  formatDate,
  guestUrl,
  wallUrl,
} from '../api'
import type { EventAdmin, PhotoAdmin } from '../types'
import { EventQrModal } from '../components/EventQrModal'
import { LogoMark } from '../components/LogoMark'
import { Modal } from '../components/Modal'
import { PhotoLightbox } from '../components/PhotoLightbox'
import { useToast } from '../components/Toast'

export function AdminEventPage() {
  const { eventId } = useParams()
  const navigate = useNavigate()
  const toast = useToast()

  const [event, setEvent] = useState<EventAdmin | null>(null)
  const [photos, setPhotos] = useState<PhotoAdmin[]>([])
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tab, setTab] = useState<'photos' | 'settings'>('photos')
  const [filter, setFilter] = useState<'all' | 'approved' | 'pending'>('all')
  const [qrOpen, setQrOpen] = useState(false)
  const [lightboxId, setLightboxId] = useState<number | null>(null)
  const [photoToDelete, setPhotoToDelete] = useState<PhotoAdmin | null>(null)
  const [deleteEventOpen, setDeleteEventOpen] = useState(false)
  const [busyPhotoId, setBusyPhotoId] = useState<number | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [savingMeta, setSavingMeta] = useState(false)
  const [savingEvent, setSavingEvent] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('')

  // Schützt vor dem Polling-Race: Antworten eines älteren GET dürfen
  // laufende/gerade abgeschlossene Änderungen (Toggle, Speichern, Löschen)
  // nicht mit veralteten Daten überschreiben.
  const loadSeq = useRef(0)
  const mutationTick = useRef(0)
  const mutationDepth = useRef(0)

  function beginMutation() {
    mutationDepth.current += 1
    mutationTick.current += 1
  }

  function endMutation() {
    mutationDepth.current = Math.max(0, mutationDepth.current - 1)
    mutationTick.current += 1
  }

  const load = useCallback(
    async (silent = false) => {
      if (!eventId) return
      const seq = ++loadSeq.current
      const tick = mutationTick.current
      try {
        const [eventResult, photosResult] = await Promise.all([
          api<{ event: EventAdmin }>(`/api/admin/events/${eventId}`),
          api<{ photos: PhotoAdmin[] }>(`/api/admin/events/${eventId}/photos`),
        ])
        if (seq !== loadSeq.current || tick !== mutationTick.current) return
        setEvent(eventResult.event)
        setPhotos(photosResult.photos)
        setNotFound(false)
        setLoadError(null)
      } catch (err) {
        if (seq !== loadSeq.current || tick !== mutationTick.current) return
        if (err instanceof ApiError && err.status === 404) {
          // Auch beim stillen Polling: Event wurde inzwischen gelöscht.
          setNotFound(true)
          setLoadError(null)
        } else if (!silent) {
          setLoadError(errorMessage(err, 'Event konnte nicht geladen werden.'))
        }
      } finally {
        if (seq === loadSeq.current && tick === mutationTick.current && !silent) {
          setLoading(false)
        }
      }
    },
    [eventId],
  )

  useEffect(() => {
    setLoading(true)
    setEvent(null)
    setPhotos([])
    setNotFound(false)
    setLoadError(null)
    setTab('photos')
    setFilter('all')
    setLightboxId(null)
    load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && mutationDepth.current === 0) load(true)
    }, 4000)
    const handleFocus = () => {
      if (mutationDepth.current === 0) load(true)
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && mutationDepth.current === 0) load(true)
    }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [eventId, load])

  useEffect(() => {
    if (event) {
      setTitle(event.title)
      setDate(event.event_date)
    }
    // Absichtlich nur beim Event-Wechsel: laufende Eingaben nicht durch Polling überschreiben.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event?.id])

  const approvedCount = photos.filter((photo) => photo.status === 'approved').length
  const pendingCount = photos.filter((photo) => photo.status === 'pending').length
  const visiblePhotos =
    filter === 'all' ? photos : photos.filter((photo) => photo.status === filter)
  const lightboxPhoto = lightboxId !== null ? photos.find((photo) => photo.id === lightboxId) ?? null : null
  const metaDirty = Boolean(event && (title.trim() !== event.title || date !== event.event_date))

  async function copy(value: string, label: string) {
    const ok = await copyText(value)
    toast(
      ok ? `${label} kopiert.` : 'Kopieren nicht möglich – bitte den Link markieren.',
      ok ? 'success' : 'error',
    )
  }

  async function patchEvent(
    partial: Partial<
      Pick<EventAdmin, 'title' | 'event_date' | 'auto_approve' | 'uploads_paused' | 'slideshow_seconds'>
    >,
    successMessage: string,
  ) {
    if (!event) return
    beginMutation()
    setSavingEvent(true)
    try {
      const result = await api<{ event: EventAdmin }>(`/api/admin/events/${event.id}`, {
        method: 'PATCH',
        body: JSON.stringify(partial),
      })
      setEvent(result.event)
      if (partial.title !== undefined) setTitle(result.event.title)
      if (partial.event_date !== undefined) setDate(result.event.event_date)
      toast(successMessage, 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSavingEvent(false)
      endMutation()
    }
  }

  async function saveMeta(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault()
    if (!event) return
    if (!title.trim()) {
      toast('Bitte gib einen Event-Namen ein.', 'error')
      return
    }
    beginMutation()
    setSavingMeta(true)
    try {
      const result = await api<{ event: EventAdmin }>(`/api/admin/events/${event.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: title.trim(), event_date: date }),
      })
      setEvent(result.event)
      setTitle(result.event.title)
      setDate(result.event.event_date)
      toast('Änderungen gespeichert.', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSavingMeta(false)
      endMutation()
    }
  }

  async function approvePhoto(photo: PhotoAdmin) {
    if (!event) return
    beginMutation()
    setBusyPhotoId(photo.id)
    try {
      await api<{ photo: PhotoAdmin }>(
        `/api/admin/events/${event.id}/photos/${photo.id}/approve`,
        { method: 'POST' },
      )
      await load(true)
      toast('Foto freigegeben – es ist jetzt an der Wand.', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBusyPhotoId(null)
      endMutation()
    }
  }

  async function approveAll() {
    if (!event) return
    const pending = photos.filter((photo) => photo.status === 'pending')
    if (pending.length === 0) return
    beginMutation()
    setBulkBusy(true)
    try {
      for (const photo of pending) {
        await api(`/api/admin/events/${event.id}/photos/${photo.id}/approve`, { method: 'POST' })
      }
      await load(true)
      toast(`${pending.length} ${pending.length === 1 ? 'Foto' : 'Fotos'} freigegeben.`, 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
      await load(true)
    } finally {
      setBulkBusy(false)
      endMutation()
    }
  }

  async function deletePhoto() {
    if (!event || !photoToDelete) return
    beginMutation()
    setDeleteBusy(true)
    try {
      await api(`/api/admin/events/${event.id}/photos/${photoToDelete.id}`, { method: 'DELETE' })
      setPhotos((current) => current.filter((photo) => photo.id !== photoToDelete.id))
      if (lightboxId === photoToDelete.id) setLightboxId(null)
      setPhotoToDelete(null)
      await load(true)
      toast('Foto gelöscht.', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setDeleteBusy(false)
      endMutation()
    }
  }

  async function deleteEvent() {
    if (!event) return
    beginMutation()
    setDeleteBusy(true)
    try {
      await api(`/api/admin/events/${event.id}`, { method: 'DELETE' })
      toast('Event gelöscht.')
      navigate('/admin', { replace: true })
    } catch (err) {
      toast(errorMessage(err), 'error')
      setDeleteBusy(false)
      endMutation()
    }
  }

  if (loading) {
    return (
      <div className="route-loading" role="status" aria-label="Event wird geladen">
        <LogoMark size={46} />
        <span className="spinner" aria-hidden="true" />
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="page">
        <div className="state-card">
          <span className="state-card__icon">
            <Images size={24} aria-hidden="true" />
          </span>
          <h2>Event nicht gefunden</h2>
          <p>Vielleicht wurde es gelöscht oder der Link stimmt nicht.</p>
          <Link to="/admin" className="btn btn--dark">
            <ArrowLeft size={16} aria-hidden="true" /> Zu den Events
          </Link>
        </div>
      </div>
    )
  }

  if (loadError || !event) {
    return (
      <div className="page">
        <div className="state-card" role="alert">
          <span className="state-card__icon state-card__icon--error">
            <TriangleAlert size={24} aria-hidden="true" />
          </span>
          <h2>Event konnte nicht geladen werden</h2>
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
  const wall = wallUrl(event.slug)
  const slideOptions = Array.from(
    new Set([3, 5, 7, 10, 15, 20, 30, event.slideshow_seconds]),
  ).sort((a, b) => a - b)

  return (
    <div className="page page--event">
      <Link to="/admin" className="back-link">
        <ArrowLeft size={16} aria-hidden="true" /> Alle Events
      </Link>

      <header className="event-head">
        <div className="event-head__main">
          <div className="event-head__pills">
            {event.uploads_paused ? (
              <span className="pill pill--paused">Uploads pausiert</span>
            ) : (
              <span className="pill pill--live">
                <span className="dot dot--live" aria-hidden="true" /> Live
              </span>
            )}
            {event.auto_approve ? (
              <span className="pill pill--neutral">Automatische Freigabe</span>
            ) : (
              <span className="pill pill--moderation">Manuelle Freigabe</span>
            )}
          </div>
          <h1>{event.title}</h1>
          <p className="event-head__meta">
            <CalendarDays size={16} aria-hidden="true" /> {formatDate(event.event_date)}
          </p>
        </div>

        <div className="event-actions">
          <a
            className="btn btn--dark"
            href={`/wall/${event.slug}`}
            target="_blank"
            rel="noreferrer"
          >
            <MonitorPlay size={17} aria-hidden="true" /> Wand öffnen
          </a>
          <button type="button" className="btn btn--ghost" onClick={() => copy(guest, 'Gäste-Link')}>
            <Link2 size={17} aria-hidden="true" /> Gäste-Link
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setQrOpen(true)}>
            <QrCode size={17} aria-hidden="true" /> QR &amp; Poster
          </button>
          {approvedCount > 0 ? (
            <a
              className="btn btn--ghost"
              href={`/api/admin/events/${event.id}/zip`}
              download
              title="Alle freigegebenen Fotos als ZIP"
            >
              <Download size={17} aria-hidden="true" /> ZIP
            </a>
          ) : (
            <button
              type="button"
              className="btn btn--ghost"
              disabled
              title="Noch keine freigegebenen Fotos"
            >
              <Download size={17} aria-hidden="true" /> ZIP
            </button>
          )}
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="Event-Ansichten">
        <button
          type="button"
          role="tab"
          id="tab-photos"
          aria-selected={tab === 'photos'}
          aria-controls="panel-photos"
          className={`tab${tab === 'photos' ? ' is-active' : ''}`}
          onClick={() => setTab('photos')}
        >
          <Images size={17} aria-hidden="true" /> Fotos
          <span className="tab__count">{photos.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          id="tab-settings"
          aria-selected={tab === 'settings'}
          aria-controls="panel-settings"
          className={`tab${tab === 'settings' ? ' is-active' : ''}`}
          onClick={() => setTab('settings')}
        >
          <SlidersHorizontal size={17} aria-hidden="true" /> Einstellungen
        </button>
      </div>

      {tab === 'photos' ? (
        <section
          id="panel-photos"
          role="tabpanel"
          aria-labelledby="tab-photos"
          className="event-panel"
        >
          {pendingCount > 0 && (
            <div className="pending-banner">
              <span className="pending-banner__icon" aria-hidden="true">
                <Clock size={20} />
              </span>
              <div className="pending-banner__copy">
                <strong>
                  {pendingCount} {pendingCount === 1 ? 'Foto wartet' : 'Fotos warten'} auf deine
                  Freigabe
                </strong>
                <p>Erst nach dem Freigeben erscheinen sie an der Wand.</p>
              </div>
              <div className="pending-banner__actions">
                {filter !== 'pending' && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setFilter('pending')}
                  >
                    Ansehen
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--accent btn--sm"
                  onClick={approveAll}
                  disabled={bulkBusy}
                >
                  {bulkBusy ? 'Wird freigegeben …' : 'Alle freigeben'}
                </button>
              </div>
            </div>
          )}

          {event.uploads_paused && (
            <div className="notice notice--warning">
              <PauseCircle size={19} aria-hidden="true" />
              <div>
                <strong>Uploads sind pausiert.</strong>
                <p>Gäste können gerade keine Fotos hochladen. Die Wand läuft weiter.</p>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setTab('settings')}
              >
                Fortsetzen
              </button>
            </div>
          )}

          {photos.length > 0 && (
            <div className="photo-toolbar">
              <div className="filter-pills" role="group" aria-label="Fotos filtern">
                <button
                  type="button"
                  className={`filter-pill${filter === 'all' ? ' is-active' : ''}`}
                  onClick={() => setFilter('all')}
                >
                  Alle <span>{photos.length}</span>
                </button>
                <button
                  type="button"
                  className={`filter-pill${filter === 'approved' ? ' is-active' : ''}`}
                  onClick={() => setFilter('approved')}
                >
                  Freigegeben <span>{approvedCount}</span>
                </button>
                <button
                  type="button"
                  className={`filter-pill${filter === 'pending' ? ' is-active' : ''}`}
                  onClick={() => setFilter('pending')}
                >
                  Wartet <span>{pendingCount}</span>
                </button>
              </div>
              <span className="photo-toolbar__hint">Aktualisiert sich automatisch</span>
            </div>
          )}

          {photos.length === 0 ? (
            <div className="photo-empty">
              <span className="photo-empty__icon" aria-hidden="true">
                <Images size={26} />
              </span>
              <h3>Noch keine Fotos</h3>
              <p>
                Öffne die Wand auf dem TV und teile den QR-Code. Sobald jemand ein Foto schickt,
                erscheint es hier.
              </p>
              <div className="photo-empty__actions">
                <a
                  className="btn btn--dark btn--sm"
                  href={`/wall/${event.slug}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MonitorPlay size={16} aria-hidden="true" /> Wand öffnen
                </a>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setQrOpen(true)}
                >
                  <QrCode size={16} aria-hidden="true" /> QR &amp; Poster
                </button>
              </div>
            </div>
          ) : visiblePhotos.length === 0 ? (
            <div className="photo-empty photo-empty--compact">
              <h3>Keine Fotos in diesem Filter</h3>
              <p>In dieser Ansicht gibt es gerade nichts anzuzeigen.</p>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setFilter('all')}
              >
                Alle Fotos zeigen
              </button>
            </div>
          ) : (
            <div className="photo-grid">
              {visiblePhotos.map((photo) => (
                <PhotoTile
                  key={photo.id}
                  photo={photo}
                  busy={busyPhotoId === photo.id}
                  onOpen={() => setLightboxId(photo.id)}
                  onApprove={() => approvePhoto(photo)}
                  onDelete={() => setPhotoToDelete(photo)}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <section
          id="panel-settings"
          role="tabpanel"
          aria-labelledby="tab-settings"
          className="event-panel settings-grid"
        >
          <form className="settings-card" onSubmit={saveMeta}>
            <div className="settings-card__head">
              <h3>Event-Details</h3>
              <p>Name und Datum erscheinen auf der Wand, im Gäste-Link und auf dem Poster.</p>
            </div>
            <div className="field">
              <label htmlFor="edit-title">Event-Name</label>
              <input
                id="edit-title"
                className="input"
                value={title}
                onChange={(inputEvent) => setTitle(inputEvent.target.value)}
                maxLength={80}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="edit-date">Datum</label>
              <input
                id="edit-date"
                type="date"
                className="input"
                value={date}
                onChange={(inputEvent) => setDate(inputEvent.target.value)}
                required
              />
            </div>
            <div className="settings-card__foot">
              <button
                type="submit"
                className="btn btn--dark btn--sm"
                disabled={savingMeta || !metaDirty}
              >
                <Save size={16} aria-hidden="true" />
                {savingMeta ? 'Speichert …' : 'Änderungen speichern'}
              </button>
            </div>
          </form>

          <div className="settings-card">
            <div className="settings-card__head">
              <h3>Ablauf</h3>
              <p>Bestimme, wie Fotos auf die Wand kommen.</p>
            </div>
            <div className="toggle-row">
              <div>
                <strong>Fotos automatisch freigeben</strong>
                <p>Aus: Neue Fotos warten auf dein Okay, bevor sie an der Wand erscheinen.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={event.auto_approve}
                aria-label="Fotos automatisch freigeben"
                className={`switch${event.auto_approve ? ' is-on' : ''}`}
                disabled={savingEvent}
                onClick={() =>
                  patchEvent(
                    { auto_approve: !event.auto_approve },
                    event.auto_approve
                      ? 'Manuelle Freigabe aktiviert.'
                      : 'Automatische Freigabe aktiviert.',
                  )
                }
              >
                <span />
              </button>
            </div>
            <div className="toggle-row">
              <div>
                <strong>Uploads pausieren</strong>
                <p>Notfall-Schalter: Gäste können gerade nichts hochladen. Die Wand läuft weiter.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={event.uploads_paused}
                aria-label="Uploads pausieren"
                className={`switch switch--danger${event.uploads_paused ? ' is-on' : ''}`}
                disabled={savingEvent}
                onClick={() =>
                  patchEvent(
                    { uploads_paused: !event.uploads_paused },
                    event.uploads_paused ? 'Uploads wieder aktiv.' : 'Uploads pausiert.',
                  )
                }
              >
                <span />
              </button>
            </div>
            <div className="field field--inline">
              <div>
                <label htmlFor="slideshow-seconds">Bildwechsel auf der Wand</label>
                <p className="field-hint">Wie lange bleibt ein Foto stehen, wenn nichts Neues kommt?</p>
              </div>
              <select
                id="slideshow-seconds"
                className="input input--select"
                value={event.slideshow_seconds}
                disabled={savingEvent}
                onChange={(changeEvent) =>
                  patchEvent(
                    { slideshow_seconds: Number(changeEvent.target.value) },
                    'Bildwechsel gespeichert.',
                  )
                }
              >
                {slideOptions.map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds} Sekunden
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="settings-card settings-card--wide">
            <div className="settings-card__head">
              <h3>Links</h3>
              <p>Diese Adressen kannst du teilen.</p>
            </div>
            <div className="link-row">
              <span className="link-row__label">
                <strong>Für Gäste</strong>
                <small>QR-Code &amp; Foto-Upload</small>
              </span>
              <div className="copy-field">
                <input
                  readOnly
                  value={guest}
                  aria-label="Gäste-Link"
                  onFocus={(focusEvent) => focusEvent.currentTarget.select()}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => copy(guest, 'Gäste-Link')}
                  aria-label="Gäste-Link kopieren"
                >
                  <Link2 size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="link-row">
              <span className="link-row__label">
                <strong>Für TV &amp; Beamer</strong>
                <small>Vollbild-Wand im Browser</small>
              </span>
              <div className="copy-field">
                <input
                  readOnly
                  value={wall}
                  aria-label="Wand-Link"
                  onFocus={(focusEvent) => focusEvent.currentTarget.select()}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => copy(wall, 'Wand-Link')}
                  aria-label="Wand-Link kopieren"
                >
                  <Link2 size={18} aria-hidden="true" />
                </button>
                <a
                  className="icon-btn"
                  href={`/wall/${event.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Wand öffnen"
                  title="Wand öffnen"
                >
                  <MonitorPlay size={18} aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>

          <div className="settings-card settings-card--danger settings-card--wide">
            <div className="settings-card__head">
              <h3>Event löschen</h3>
              <p>
                Entfernt das Event, alle Fotos und den Gäste- und Wand-Link. Das lässt sich nicht
                rückgängig machen.
              </p>
            </div>
            <button
              type="button"
              className="btn btn--danger-ghost btn--sm"
              onClick={() => setDeleteEventOpen(true)}
            >
              <Trash2 size={16} aria-hidden="true" /> Event löschen
            </button>
          </div>
        </section>
      )}

      {qrOpen && <EventQrModal event={event} onClose={() => setQrOpen(false)} />}

      {lightboxPhoto && (
        <PhotoLightbox
          title={lightboxPhoto.guest_name ? `Foto von ${lightboxPhoto.guest_name}` : 'Foto'}
          subtitle={`${formatDate(event.event_date)} · ${
            lightboxPhoto.status === 'pending' ? 'Wartet auf Freigabe' : 'Freigegeben'
          }`}
          imageUrl={lightboxPhoto.full_url}
          caption={lightboxPhoto.caption}
          onClose={() => setLightboxId(null)}
          footer={
            <>
              {lightboxPhoto.status === 'pending' && (
                <button
                  type="button"
                  className="btn btn--accent"
                  onClick={() => approvePhoto(lightboxPhoto)}
                  disabled={busyPhotoId === lightboxPhoto.id}
                >
                  <Check size={17} aria-hidden="true" />
                  {busyPhotoId === lightboxPhoto.id ? 'Wird freigegeben …' : 'Freigeben'}
                </button>
              )}
              <button
                type="button"
                className="btn btn--danger-ghost"
                onClick={() => {
                  setPhotoToDelete(lightboxPhoto)
                  setLightboxId(null)
                }}
              >
                <Trash2 size={17} aria-hidden="true" /> Löschen
              </button>
            </>
          }
        />
      )}

      {photoToDelete && (
        <Modal
          eyebrow="Foto entfernen"
          title="Foto wirklich löschen?"
          size="sm"
          onClose={() => !deleteBusy && setPhotoToDelete(null)}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setPhotoToDelete(null)}
                disabled={deleteBusy}
              >
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={deletePhoto}
                disabled={deleteBusy}
              >
                {deleteBusy ? (
                  <>
                    <span className="spinner spinner--light spinner--sm" aria-hidden="true" />{' '}
                    Wird gelöscht …
                  </>
                ) : (
                  <>
                    <Trash2 size={16} aria-hidden="true" /> Endgültig löschen
                  </>
                )}
              </button>
            </>
          }
        >
          <p className="modal-text">
            Das Foto wird von der Wand entfernt und endgültig vom Server gelöscht. Diese Aktion
            kann nicht rückgängig gemacht werden.
          </p>
        </Modal>
      )}

      {deleteEventOpen && (
        <Modal
          eyebrow="Endgültig"
          title="Event löschen?"
          size="sm"
          onClose={() => !deleteBusy && setDeleteEventOpen(false)}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setDeleteEventOpen(false)}
                disabled={deleteBusy}
              >
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={deleteEvent}
                disabled={deleteBusy}
              >
                {deleteBusy ? (
                  <>
                    <span className="spinner spinner--light spinner--sm" aria-hidden="true" />{' '}
                    Wird gelöscht …
                  </>
                ) : (
                  <>
                    <Trash2 size={16} aria-hidden="true" /> Event endgültig löschen
                  </>
                )}
              </button>
            </>
          }
        >
          <p className="modal-text">
            Alle Fotos und Einstellungen von <strong>{event.title}</strong> werden unwiderruflich
            gelöscht. Der Gäste-Link und die Wand funktionieren danach nicht mehr.
          </p>
        </Modal>
      )}
    </div>
  )
}

function PhotoTile({
  photo,
  busy,
  onOpen,
  onApprove,
  onDelete,
}: {
  photo: PhotoAdmin
  busy: boolean
  onOpen: () => void
  onApprove: () => void
  onDelete: () => void
}) {
  return (
    <article className={`photo-tile${photo.status === 'pending' ? ' is-pending' : ''}`}>
      <button
        type="button"
        className="photo-tile__open"
        onClick={onOpen}
        aria-label={photo.guest_name ? `Foto von ${photo.guest_name} vergrößern` : 'Foto vergrößern'}
      >
        <img
          src={photo.thumb_url}
          alt={photo.caption ? `Foto: ${photo.caption}` : 'Hochgeladenes Foto'}
          loading="lazy"
        />
      </button>
      {photo.status === 'pending' && (
        <span className="photo-tile__badge">
          <Clock size={13} aria-hidden="true" /> Wartet
        </span>
      )}
      <div className="photo-tile__actions">
        {photo.status === 'pending' && (
          <button
            type="button"
            className="tile-btn tile-btn--approve"
            onClick={onApprove}
            disabled={busy}
            aria-label="Foto freigeben"
            title="Freigeben"
          >
            {busy ? (
              <span className="spinner spinner--light spinner--sm" aria-hidden="true" />
            ) : (
              <Check size={18} aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="button"
          className="tile-btn tile-btn--delete"
          onClick={onDelete}
          aria-label="Foto löschen"
          title="Löschen"
        >
          <Trash2 size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="photo-tile__meta">
        <span>{photo.guest_name || 'Gast'}</span>
      </div>
    </article>
  )
}
