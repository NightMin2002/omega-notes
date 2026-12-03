import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isNoteId, normalizeNote } from './note-format'
import type { CloudNotes, RemoteNote, RemoteRevision } from './sync-engine'

export const AUTH_STORAGE_KEY = 'omega-cloud-auth'

export function normalizeCloudUrl(input: string): string {
  const url = new URL(input.trim())
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('请输入项目首页的 HTTPS 地址。')
  }
  return url.origin
}

export function validatePublishableKey(input: string): string {
  const key = input.trim()
  if (/^sb_publishable_[\w-]+$/.test(key)) return key
  try {
    const body = key.split('.')[1]
    if (body && JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon') return key
  } catch { /* handled below */ }
  throw new Error('请使用 Publishable key 或旧版 anon key。')
}

const timedFetch: typeof fetch = async (input, init) => {
  const controller = new AbortController()
  const upstream = init?.signal
  const cancel = () => controller.abort()
  if (upstream?.aborted) cancel()
  else upstream?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, 15_000)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    upstream?.removeEventListener('abort', cancel)
  }
}

export function createCloudClient(url: string, key: string) {
  return createClient(url, key, {
    auth: { detectSessionInUrl: false, storageKey: AUTH_STORAGE_KEY },
    global: { fetch: timedFetch },
  })
}

function toRevision(row: { note_id: unknown; revision: unknown }): RemoteRevision {
  if (!isNoteId(row.note_id) || typeof row.revision !== 'string') throw new Error('云端笔记记录格式有误。')
  return { id: row.note_id, revision: row.revision }
}

function toNote(row: { note_id: unknown; revision: unknown; note: unknown }): RemoteNote {
  const version = toRevision(row)
  if (row.note === null) return { ...version, note: null }
  if (!row.note || typeof row.note !== 'object' || !('id' in row.note) || row.note.id !== version.id ||
    !('title' in row.note) || typeof row.note.title !== 'string' || !('content' in row.note) || typeof row.note.content !== 'string') {
    throw new Error('云端笔记内容格式有误。')
  }
  return { ...version, note: normalizeNote(row.note, version.id) }
}

export function supabaseNotes(client: SupabaseClient, userId: string, signal: AbortSignal): CloudNotes {
  return {
    async list() {
      const records: RemoteRevision[] = []
      let lastId: string | undefined
      do {
        const base = client.from('omega_notes').select('note_id,revision').eq('user_id', userId)
          .order('note_id').limit(200).abortSignal(signal)
        const { data, error } = await (lastId ? base.gt('note_id', lastId) : base)
        if (error) throw error
        if (!data.length) break
        const page = data.map(toRevision)
        records.push(...page)
        lastId = page[page.length - 1]?.id
      } while (lastId)
      return records
    },
    async read(ids) {
      const { data, error } = await client.from('omega_notes').select('note_id,revision,note')
        .eq('user_id', userId).in('note_id', ids).abortSignal(signal)
      if (error) throw error
      return data.map(toNote)
    },
    async write(record) {
      const { data, error } = await client.rpc('omega_write_note', {
        p_user_id: userId,
        p_note_id: record.id,
        p_revision: record.revision,
        p_base_revision: record.baseRevision,
        p_note: record.note,
      }).abortSignal(signal)
      if (error) throw error
      return data === true
    },
  }
}
