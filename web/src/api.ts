import type { StreamEvent } from './types'

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  let response: Response
  try {
    response = await fetch(path, { credentials: 'same-origin', ...init, headers })
  } catch {
    throw new ApiError(0, 'Keine Verbindung zum Server. Bitte prüfe das Netzwerk.')
  }
  const contentType = response.headers.get('content-type') ?? ''
  let payload: unknown = null
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
  }
  if (!response.ok) {
    let message = 'Etwas ist schiefgelaufen. Bitte versuche es noch einmal.'
    if (payload && typeof payload === 'object' && 'detail' in payload) {
      const detail = (payload as { detail?: unknown }).detail
      if (typeof detail === 'string') message = detail
      else if (Array.isArray(detail)) message = 'Bitte prüfe deine Eingaben.'
    } else if (response.status === 413) {
      message = 'Das Foto ist zu groß.'
    } else if (response.status === 429) {
      message = 'Zu viele Anfragen – bitte kurz warten.'
    }
    if (response.status === 401 && path.startsWith('/api/admin/')) {
      window.dispatchEvent(new Event('fw:unauthorized'))
    }
    throw new ApiError(response.status, message)
  }
  return payload as T
}

export function errorMessage(error: unknown, fallback = 'Etwas ist schiefgelaufen.'): string {
  if (error instanceof Error && error.message) return error.message
  return fallback
}

export type StreamStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed'

export function subscribeEvent(
  slug: string,
  onEvent: (event: StreamEvent) => void,
  onStatus?: (status: StreamStatus) => void,
): () => void {
  const source = new EventSource(`/api/public/events/${encodeURIComponent(slug)}/stream`)
  onStatus?.('connecting')
  source.onopen = () => onStatus?.('connected')
  source.onmessage = (message) => {
    try {
      onEvent(JSON.parse(message.data) as StreamEvent)
    } catch {
      // Ignorieren: unvollständige Nachricht
    }
  }
  source.onerror = () => onStatus?.('reconnecting')
  return () => {
    source.close()
    onStatus?.('closed')
  }
}

export function guestUrl(slug: string): string {
  return `${window.location.origin}/e/${slug}`
}

export function wallUrl(slug: string): string {
  return `${window.location.origin}/wall/${slug}`
}

export function posterUrl(slug: string): string {
  return `${window.location.origin}/poster/${slug}`
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback unten
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}

const LONG_DATE = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const SHORT_DATE = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})
const MONTH_SHORT = new Intl.DateTimeFormat('de-DE', { month: 'short' })
const WEEKDAY = new Intl.DateTimeFormat('de-DE', { weekday: 'short' })

function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, (month || 1) - 1, day || 1, 12, 0, 0)
}

export function formatDate(value: string): string {
  if (!value) return ''
  return LONG_DATE.format(parseDate(value))
}

export function formatDateShort(value: string): string {
  if (!value) return ''
  return SHORT_DATE.format(parseDate(value))
}

export function dateParts(value: string): { day: string; month: string; weekday: string } {
  const date = parseDate(value || new Date().toISOString().slice(0, 10))
  return {
    day: String(date.getDate()),
    month: MONTH_SHORT.format(date).replace('.', '').toUpperCase(),
    weekday: WEEKDAY.format(date).replace('.', ''),
  }
}

export function todayIso(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function hostLabel(): string {
  return window.location.host
}
