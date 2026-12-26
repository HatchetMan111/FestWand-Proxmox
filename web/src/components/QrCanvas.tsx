import { useEffect, useRef } from 'react'
import QRCode from 'qrcode'

interface QrCanvasProps {
  value: string
  size?: number
  className?: string
  dark?: string
  light?: string
  label?: string
}

export function QrCanvas({
  value,
  size = 180,
  className,
  dark = '#17130f',
  light = '#fffdf8',
  label,
}: QrCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pixelSize = Math.max(240, Math.round(size * 2.5))

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    QRCode.toCanvas(canvas, value, {
      width: pixelSize,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark, light },
    }).catch(() => {
      if (!cancelled) {
        // Fehler wird nicht als UI-Fehler ausgegeben; der Link steht daneben.
      }
    })
    return () => {
      cancelled = true
    }
  }, [value, pixelSize, dark, light])

  return (
    <canvas
      ref={canvasRef}
      className={className}
      width={pixelSize}
      height={pixelSize}
      style={{ width: `${size}px`, maxWidth: '100%', height: 'auto', display: 'block' }}
      role="img"
      aria-label={label ?? `QR-Code für ${value}`}
    />
  )
}

export async function qrPngDataUrl(value: string, size = 1200): Promise<string> {
  return QRCode.toDataURL(value, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#17130f', light: '#fffdf8' },
  })
}
