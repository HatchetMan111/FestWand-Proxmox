export interface PhotoPublic {
  id: number
  guest_name: string | null
  caption: string | null
  created_at: string
  width: number | null
  height: number | null
  thumb_url: string
  full_url: string
}

export interface PhotoAdmin {
  id: number
  event_id: number
  guest_name: string | null
  caption: string | null
  original_name: string | null
  status: 'approved' | 'pending'
  created_at: string
  width: number | null
  height: number | null
  thumb_url: string
  full_url: string
}

export interface EventPublicMeta {
  slug: string
  title: string
  event_date: string
  auto_approve: boolean
  uploads_paused: boolean
  slideshow_seconds: number
}

export interface EventPublic extends EventPublicMeta {
  photos: PhotoPublic[]
}

export interface EventAdmin extends EventPublicMeta {
  id: number
  created_at: string
  updated_at: string
  photo_count: number
  approved_count: number
  pending_count: number
  cover_url: string | null
}

export type StreamEvent =
  | { type: 'photo_added'; photo: PhotoPublic }
  | { type: 'photo_removed'; photo_id: number }
  | { type: 'event_updated'; event: EventPublicMeta }
  | { type: 'event_deleted' }

export type UploadResult = {
  status: 'approved' | 'pending'
  message: string
  photo: PhotoPublic | null
}
