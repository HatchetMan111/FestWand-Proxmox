import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  CalendarDays,
  Camera,
  CheckCircle2,
  ImagePlus,
  Images,
  MonitorPlay,
  PauseCircle,
  RefreshCw,
  Send,
  Sparkles,
  TriangleAlert,
  Upload,
} from 'lucide-react'
import {
  ApiError,
  api,
  errorMessage,
  formatDate,
  formatDateShort,
  subscribeEvent,
} from '../api'
import type { EventPublic, PhotoPublic, UploadResult } from '../types'
import { Logo } from '../components/Logo'
import { LogoMark } from '../components/LogoMark'
import { PhotoLightbox } from '../components/PhotoLightbox'

type Phase = 'idle' | 'selected' | 'uploading' | 'success'

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024

export function GuestPage() {
  const { slug = '' } = useParams()
  const [data, setData] = useState<EventPublic | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [ended, setEnded] = useState(false)

  const [phase, setPhase] = useState<Phase>('idle')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [name, setName] = useState('')
  const [caption, setCaption] = useState('')
  const [result, setResult] = useState<UploadResult | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [lightboxPhoto, setLightboxPhoto] = useState<PhotoPublic | null>(null)
  const captureRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)

  const load = useCallback(
    async (silent = false) => {
      try {
        const response = await api<EventPublic>(
          `/api/public/events/${encodeURIComponent(slug)}`,
        )
        setData(response)
        setNotFound(false)
        setLoadError(null)
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          if (silent) setEnded(true)
          else setNotFound(true)
        } else if (!silent) {
          setLoadError(errorMessage(err, 'Event konnte nicht geladen werden.'))
        }
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [slug],
  )

  useEffect(() => {
    setLoading(true)
    setData(null)
    setNotFound(false)
    setLoadError(null)
    setEnded(false)
    setPhase('idle')
    setFile(null)
    setPreview(null)
    setPreviewFailed(false)
    setName('')
    setCaption('')
    setResult(null)
    setUploadError(null)
    load()
  }, [slug, load])

  useEffect(() => {
    if (!slug || ended) return
    let connectedOnce = false
    return subscribeEvent(
      slug,
      (event) => {
        if (event.type === 'event_deleted') {
          setEnded(true)
          return
        }
        if (event.type === 'event_updated') {
          setData((previous) => (previous ? { ...previous, ...event.event } : previous))
          return
        }
        if (event.type === 'photo_added') {
          setData((previous) => {
            if (!previous || previous.photos.some((photo) => photo.id === event.photo.id)) {
              return previous
            }
            return {
              ...previous,
              photos: [...previous.photos, event.photo].sort(
                (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
              ),
            }
          })
          return
        }
        if (event.type === 'photo_removed') {
          setData((previous) =>
            previous
              ? {
                  ...previous,
                  photos: previous.photos.filter((photo) => photo.id !== event.photo_id),
                }
              : previous,
          )
          setLightboxPhoto((previous) =>
            previous && previous.id === event.photo_id ? null : previous,
          )
        }
      },
      (status) => {
        if (status === 'connected') {
          if (connectedOnce) load(true)
          connectedOnce = true
        } else if (status === 'reconnecting') {
          // Event könnte während der Trennung gelöscht worden sein: leise
          // nachfragen; bei 404 wird die Seite auf „beendet“ umgeschaltet.
          load(true)
        }
      },
    )
  }, [ended, slug, load])

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview)
    }
  }, [preview])

  function pickFile(files: FileList | null) {
    setUploadError(null)
    const candidate = files?.[0]
    if (!candidate) return
    const looksLikeImage =
      candidate.type.startsWith('image/') || /\.(heic|heif)$/i.test(candidate.name)
    if (!looksLikeImage) {
      setUploadError('Bitte wähle ein Foto aus (JPG, PNG, HEIC …).')
      return
    }
    if (candidate.size > MAX_UPLOAD_BYTES) {
      setUploadError('Das Foto ist zu groß (max. 25 MB). Bitte wähle ein kleineres Foto.')
      return
    }
    setFile(candidate)
    setPreview(URL.createObjectURL(candidate))
    setPreviewFailed(false)
    setResult(null)
    setPhase('selected')
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    pickFile(event.target.files)
    event.target.value = ''
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    if (phase === 'uploading') return
    pickFile(event.dataTransfer.files)
  }

  function resetUpload() {
    setPhase('idle')
    setFile(null)
    setPreview(null)
    setPreviewFailed(false)
    setName('')
    setCaption('')
    setResult(null)
    setUploadError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file || phase === 'uploading') return
    setPhase('uploading')
    setUploadError(null)
    const formData = new FormData()
    formData.append('file', file, file.name)
    formData.append('guest_name', name.trim())
    formData.append('caption', caption.trim())
    try {
      const response = await api<UploadResult>(
        `/api/public/events/${encodeURIComponent(slug)}/photos`,
        { method: 'POST', body: formData },
      )
      setResult(response)
      setPhase('success')
      const newPhoto = response.photo
      if (newPhoto) {
        setData((previous) => {
          if (!previous || previous.photos.some((photo) => photo.id === newPhoto.id)) {
            return previous
          }
          return {
            ...previous,
            photos: [...previous.photos, newPhoto].sort(
              (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
            ),
          }
        })
      }
    } catch (err) {
      setPhase('selected')
      setUploadError(errorMessage(err, 'Hochladen fehlgeschlagen. Bitte versuche es noch einmal.'))
      if (err instanceof ApiError && err.status === 423) {
        setData((previous) => (previous ? { ...previous, uploads_paused: true } : previous))
      }
    }
  }

  if (loading) {
    return (
      <div className="guest-page guest-page--state">
        <div className="route-loading" role="status" aria-label="Wird geladen">
          <LogoMark size={46} />
          <span className="spinner" aria-hidden="true" />
        </div>
      </div>
    )
  }

  if (notFound) {
    return (
      <GuestState
        eyebrow="Nicht gefunden"
        title="Dieses Event gibt es nicht."
        text="Der Link ist ungültig oder die Fotowand wurde schon geschlossen."
        action={
          <Link to="/" className="btn btn--dark">
            Zur Startseite
          </Link>
        }
      />
    )
  }

  if (ended) {
    return (
      <GuestState
        eyebrow="Vorbei"
        title="Dieses Event ist beendet."
        text="Die Fotowand wurde geschlossen. Danke fürs Mitfeiern!"
        action={
          <Link to="/" className="btn btn--dark">
            Zur Startseite
          </Link>
        }
      />
    )
  }

  if (loadError || !data) {
    return (
      <GuestState
        eyebrow="Keine Verbindung"
        title="Wir kommen gerade nicht rein."
        text={loadError ?? 'Bitte prüfe deine Verbindung und versuche es noch einmal.'}
        action={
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
        }
      />
    )
  }

  const photos = data.photos
  const displayPhotos = [...photos].reverse()
  const photoCount = photos.length

  return (
    <div className="guest-page">
      <header className="guest-nav container">
        <Logo to="/" />
        <span className="guest-nav__date">
          <CalendarDays size={15} aria-hidden="true" /> {formatDateShort(data.event_date)}
        </span>
      </header>

      <main className="container">
        <section className="guest-hero">
          <div className="guest-intro">
            <p className="eyebrow">Fotos vom Fest</p>
            <h1>{data.title}</h1>
            <p className="guest-lead">
              {data.auto_approve
                ? 'Wir sammeln die schönsten Momente des Tages. Mach mit – dein Foto erscheint an der Wand.'
                : 'Wir sammeln die schönsten Momente des Tages. Mach mit – das Gastgeber-Team gibt dein Foto kurz frei, dann erscheint es an der Wand.'}
            </p>
            <ol className="guest-steps">
              <li>
                <span>1</span>
                <div>
                  <strong>Foto auswählen</strong>
                  <p>Aufnehmen oder aus der Galerie wählen.</p>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>Kurz etwas dazuschreiben</strong>
                  <p>Dein Name und ein Gruß sind optional.</p>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>{data.auto_approve ? 'Ab an die Wand' : 'Kurz geprüft'}</strong>
                  <p>
                    {data.auto_approve
                      ? 'Fertig – alle können dein Foto sehen.'
                      : 'Das Gastgeber-Team gibt dein Foto frei.'}
                  </p>
                </div>
              </li>
            </ol>
            <div className="guest-live">
              <span className="dot dot--live" aria-hidden="true" />
              <span>
                <strong>{photoCount}</strong> {photoCount === 1 ? 'Foto' : 'Fotos'} an der Wand
              </span>
            </div>
          </div>

          <div className="upload-wrap">
            {data.uploads_paused && phase !== 'success' ? (
              <div className="upload-card upload-card--paused">
                <span className="upload-card__icon" aria-hidden="true">
                  <PauseCircle size={30} />
                </span>
                <h2>Kurz pausiert</h2>
                <p>
                  Der Upload ist gerade pausiert. Schau gleich nochmal vorbei – die Wand läuft
                  weiter.
                </p>
              </div>
            ) : phase === 'success' && result ? (
              <div className="upload-card upload-card--success" role="status">
                <span className="success-burst" aria-hidden="true">
                  <CheckCircle2 size={46} />
                </span>
                <p className="eyebrow">
                  {result.status === 'pending' ? 'Fast geschafft' : 'Angekommen'}
                </p>
                <h2>
                  {result.status === 'pending'
                    ? 'Dein Foto wartet auf Freigabe.'
                    : 'Dein Foto ist an der Wand!'}
                </h2>
                <p>
                  {result.status === 'pending'
                    ? 'Das Gastgeber-Team schaut kurz drüber und gibt es dann frei.'
                    : 'Schau auf den Bildschirm – vielleicht bist du gerade zu sehen.'}
                </p>
                <div className="upload-success-actions">
                  <button type="button" className="btn btn--dark btn--lg" onClick={resetUpload}>
                    <Camera size={18} aria-hidden="true" /> Noch ein Foto
                  </button>
                  {result.status === 'approved' && (
                    <a
                      className="btn btn--ghost"
                      href={`/wall/${data.slug}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <MonitorPlay size={17} aria-hidden="true" /> Wand ansehen
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div
                className={`upload-card${dragging ? ' is-dragging' : ''}`}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
              >
                {phase === 'idle' || !file ? (
                  <>
                    <span className="upload-card__icon" aria-hidden="true">
                      <ImagePlus size={30} />
                    </span>
                    <h2>Dein Foto für die Wand</h2>
                    <p className="upload-card__sub">
                      Fotografieren oder aus der Galerie wählen. Dauert keine 20 Sekunden.
                    </p>
                    <div className="upload-choices">
                      <button
                        type="button"
                        className="btn btn--dark btn--lg upload-choice"
                        onClick={() => captureRef.current?.click()}
                      >
                        <Camera size={19} aria-hidden="true" /> Foto aufnehmen
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--lg upload-choice"
                        onClick={() => galleryRef.current?.click()}
                      >
                        <Images size={19} aria-hidden="true" /> Aus Galerie wählen
                      </button>
                    </div>
                    <p className="upload-drop">
                      <Upload size={14} aria-hidden="true" /> oder Foto hierher ziehen
                    </p>
                    <p className="upload-note">
                      JPG, PNG oder HEIC · max. 25 MB · Standortdaten werden entfernt
                    </p>
                  </>
                ) : (
                  <form className="upload-form" onSubmit={handleSubmit}>
                    <div className="upload-preview">
                      {preview && !previewFailed ? (
                        <img
                          src={preview}
                          alt="Vorschau des gewählten Fotos"
                          onError={() => setPreviewFailed(true)}
                        />
                      ) : (
                        <div className="upload-preview__fallback">
                          <ImagePlus size={30} aria-hidden="true" />
                          {file && <span>{file.name}</span>}
                          <small>Vorschau wird beim Hochladen erzeugt.</small>
                        </div>
                      )}
                      {phase === 'uploading' && (
                        <div className="upload-preview__busy">
                          <span className="spinner spinner--light" aria-hidden="true" /> Wird
                          hochgeladen …
                        </div>
                      )}
                    </div>
                    <div className="upload-preview__bar">
                      <strong>Foto ausgewählt</strong>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => galleryRef.current?.click()}
                        disabled={phase === 'uploading'}
                      >
                        Anderes Foto
                      </button>
                    </div>
                    <div className="field">
                      <label htmlFor="guest-name">
                        Dein Name <span className="label-optional">(optional)</span>
                      </label>
                      <input
                        id="guest-name"
                        className="input"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        maxLength={40}
                        placeholder="z. B. Anna"
                        autoComplete="given-name"
                        disabled={phase === 'uploading'}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="guest-caption">
                        Ein Gruß dazu <span className="label-optional">(optional)</span>
                      </label>
                      <input
                        id="guest-caption"
                        className="input"
                        value={caption}
                        onChange={(event) => setCaption(event.target.value)}
                        maxLength={140}
                        placeholder="z. B. Was für ein Abend!"
                        disabled={phase === 'uploading'}
                      />
                    </div>
                    {uploadError && (
                      <div className="form-error" role="alert">
                        <TriangleAlert size={16} aria-hidden="true" /> {uploadError}
                      </div>
                    )}
                    <div className="upload-submit-row">
                      <button
                        type="submit"
                        className="btn btn--accent btn--lg upload-submit"
                        disabled={phase === 'uploading'}
                      >
                        {phase === 'uploading' ? (
                          <>
                            <span className="spinner spinner--dark spinner--sm" aria-hidden="true" />{' '}
                            Wird hochgeladen …
                          </>
                        ) : (
                          <>
                            An die Wand schicken <Send size={18} aria-hidden="true" />
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={resetUpload}
                        disabled={phase === 'uploading'}
                      >
                        Abbrechen
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
            <input
              ref={captureRef}
              className="sr-only"
              type="file"
              accept="image/*,.heic,.heif"
              capture="environment"
              onChange={handleInputChange}
              tabIndex={-1}
              aria-hidden="true"
            />
            <input
              ref={galleryRef}
              className="sr-only"
              type="file"
              accept="image/*,.heic,.heif"
              onChange={handleInputChange}
              tabIndex={-1}
              aria-hidden="true"
            />
          </div>
        </section>

        <section className="guest-gallery">
          <div className="guest-gallery__head">
            <div>
              <p className="eyebrow">Live von der Wand</p>
              <h2>Schon dabei</h2>
            </div>
            <span className="guest-gallery__count">
              {photoCount} {photoCount === 1 ? 'Foto' : 'Fotos'}
            </span>
          </div>
          {photoCount === 0 ? (
            <div className="guest-empty">
              <span className="guest-empty__icon" aria-hidden="true">
                <Sparkles size={24} />
              </span>
              <h3>Noch ganz leer hier.</h3>
              <p>Sei die erste Person, die ein Foto teilt – es erscheint direkt auf der Wand.</p>
            </div>
          ) : (
            <div className="guest-gallery__grid">
              {displayPhotos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  className="guest-photo"
                  onClick={() => setLightboxPhoto(photo)}
                  aria-label={photo.caption ? `Foto vergrößern: ${photo.caption}` : 'Foto vergrößern'}
                >
                  <img
                    src={photo.thumb_url}
                    alt={photo.caption ? `Foto: ${photo.caption}` : 'Foto vom Fest'}
                    loading="lazy"
                  />
                  {(photo.guest_name || photo.caption) && (
                    <span className="guest-photo__meta">
                      {photo.caption ? `„${photo.caption}“` : `von ${photo.guest_name}`}
                      {photo.caption && photo.guest_name && <small>von {photo.guest_name}</small>}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="guest-footer">
        <Link to="/" className="guest-footer__brand">
          <LogoMark size={22} /> FestWand
        </Link>
        <span>Selbstgehostet · deine Fotos bleiben im eigenen Netz.</span>
      </footer>

      {lightboxPhoto && (
        <PhotoLightbox
          title={lightboxPhoto.guest_name ? `Foto von ${lightboxPhoto.guest_name}` : 'Foto vom Fest'}
          subtitle={formatDate(data.event_date)}
          imageUrl={lightboxPhoto.full_url}
          caption={lightboxPhoto.caption}
          onClose={() => setLightboxPhoto(null)}
        />
      )}
    </div>
  )
}

function GuestState({
  eyebrow,
  title,
  text,
  action,
}: {
  eyebrow: string
  title: string
  text: string
  action: ReactNode
}) {
  return (
    <div className="guest-page guest-page--state">
      <header className="guest-nav container">
        <Logo to="/" />
      </header>
      <main className="container">
        <div className="guest-state-card">
          <span className="guest-state-card__icon" aria-hidden="true">
            <Camera size={28} />
          </span>
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p>{text}</p>
          <div className="guest-state-card__action">{action}</div>
        </div>
      </main>
    </div>
  )
}
