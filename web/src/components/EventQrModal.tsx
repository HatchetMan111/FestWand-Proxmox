import { useState } from 'react'
import { Download, Link2, MonitorPlay, Printer } from 'lucide-react'
import { copyText, formatDate, guestUrl, wallUrl } from '../api'
import { useToast } from './Toast'
import { Modal } from './Modal'
import { QrCanvas, qrPngDataUrl } from './QrCanvas'

interface EventQrModalProps {
  event: { slug: string; title: string; event_date: string }
  onClose: () => void
}

export function EventQrModal({ event, onClose }: EventQrModalProps) {
  const toast = useToast()
  const [downloading, setDownloading] = useState(false)
  const guest = guestUrl(event.slug)
  const wall = wallUrl(event.slug)

  async function handleCopy(value: string, label: string) {
    const ok = await copyText(value)
    toast(ok ? `${label} kopiert.` : 'Kopieren nicht möglich – bitte den Link markieren.', ok ? 'success' : 'error')
  }

  async function downloadQr() {
    setDownloading(true)
    try {
      const dataUrl = await qrPngDataUrl(guest, 1400)
      const link = document.createElement('a')
      link.href = dataUrl
      link.download = `festwand-qr-${event.slug}.png`
      document.body.appendChild(link)
      link.click()
      link.remove()
      toast('QR-Code als PNG heruntergeladen.', 'success')
    } catch {
      toast('QR-Code konnte nicht erstellt werden.', 'error')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Modal eyebrow="Teilen & zeigen" title="QR-Code & Wand-Link" onClose={onClose} size="lg">
      <div className="qr-modal">
        <div className="qr-card">
          <QrCanvas
            value={guest}
            size={208}
            label={`QR-Code zum Foto-Upload für ${event.title}`}
          />
          <p className="qr-card__title">Scannen &amp; mitmachen</p>
          <p className="qr-card__event">
            {event.title} · {formatDate(event.event_date)}
          </p>
        </div>

        <div className="qr-info">
          <div>
            <p className="eyebrow">Für Gäste</p>
            <h3>Ein QR-Code reicht.</h3>
            <p className="muted">
              Gäste scannen den Code, wählen ein Foto und schicken es ab – ohne App und ohne Konto.
              Häng den Code auf, stell ihn auf den Tisch oder wirf ihn direkt an die Wand.
            </p>
          </div>

          <div className="copy-field">
            <input
              readOnly
              value={guest}
              aria-label="Gäste-Link"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleCopy(guest, 'Gäste-Link')}
              aria-label="Gäste-Link kopieren"
              title="Gäste-Link kopieren"
            >
              <Link2 size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="qr-actions">
            <button
              type="button"
              className="btn btn--dark btn--sm"
              onClick={downloadQr}
              disabled={downloading}
            >
              <Download size={16} aria-hidden="true" />
              {downloading ? 'Wird erstellt …' : 'QR als PNG'}
            </button>
            <a
              className="btn btn--ghost btn--sm"
              href={`/poster/${event.slug}`}
              target="_blank"
              rel="noreferrer"
            >
              <Printer size={16} aria-hidden="true" />
              Poster drucken
            </a>
          </div>
        </div>

        <div className="qr-wall">
          <div className="qr-wall__head">
            <div>
              <p className="eyebrow">Für TV &amp; Beamer</p>
              <h3>Wand im Browser öffnen.</h3>
            </div>
            <a
              className="btn btn--accent btn--sm"
              href={`/wall/${event.slug}`}
              target="_blank"
              rel="noreferrer"
            >
              <MonitorPlay size={16} aria-hidden="true" />
              Wand öffnen
            </a>
          </div>
          <div className="copy-field">
            <input
              readOnly
              value={wall}
              aria-label="Wand-Link"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleCopy(wall, 'Wand-Link')}
              aria-label="Wand-Link kopieren"
              title="Wand-Link kopieren"
            >
              <Link2 size={18} aria-hidden="true" />
            </button>
          </div>
          <p className="key-hint">
            <kbd>F</kbd> Vollbild <span>·</span> <kbd>Leertaste</kbd> Pause <span>·</span>{' '}
            <kbd>←</kbd> <kbd>→</kbd> blättern <span>·</span> <kbd>Q</kbd> QR-Code
          </p>
        </div>
      </div>
    </Modal>
  )
}
