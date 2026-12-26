import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

interface PhotoLightboxProps {
  title: string
  subtitle?: string
  imageUrl: string
  caption?: string | null
  onClose: () => void
  footer?: ReactNode
}

export function PhotoLightbox({ title, subtitle, imageUrl, caption, onClose, footer }: PhotoLightboxProps) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const previousActive = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKey)
      previousActive?.focus?.()
    }
  }, [])

  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <button
        ref={closeRef}
        type="button"
        className="icon-btn lightbox__close"
        onClick={onClose}
        aria-label="Schließen"
      >
        <X size={22} aria-hidden="true" />
      </button>
      <div className="lightbox__stage">
        <img src={imageUrl} alt={caption ? `Foto: ${caption}` : title} />
      </div>
      <div className="lightbox__bar">
        <div className="lightbox__meta">
          <strong>{title}</strong>
          {subtitle && <span>{subtitle}</span>}
          {caption && <p>„{caption}“</p>}
        </div>
        {footer && <div className="lightbox__actions">{footer}</div>}
      </div>
    </div>
  )
}
