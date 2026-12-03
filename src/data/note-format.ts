import { parse, stringify } from 'yaml'
import type { Note } from '../types'

export function isNoteId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
}

export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // randomUUID is unavailable on some local HTTP origins used during development.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 15) | 64
  bytes[8] = (bytes[8]! & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asDate(value: unknown, fallback: string): string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : fallback
}

export function normalizeNote(value: unknown, id: string, now = new Date().toISOString()): Note {
  const note = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const createdAt = asDate(note.createdAt, now)
  return {
    id,
    title: asText(note.title),
    content: asText(note.content),
    category: asText(note.category) || '未分类',
    tags: Array.isArray(note.tags) ? note.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    createdAt,
    updatedAt: asDate(note.updatedAt, createdAt),
    isPinned: note.isPinned === true,
    isFavorite: note.isFavorite === true,
    ...(note.isDeleted === true ? { isDeleted: true, deletedAt: asDate(note.deletedAt, createdAt) } : {}),
    ...(typeof note.sortOrder === 'number' && Number.isFinite(note.sortOrder) ? { sortOrder: note.sortOrder } : {}),
    ...(isNoteId(note.parentId) && note.parentId !== id ? { parentId: note.parentId } : {}),
  }
}

export function readMarkdownNote(filename: string, raw: string): Partial<Note> {
  const stem = filename.replace(/\.md$/i, '')
  const text = raw.replace(/^\uFEFF/, '')
  const header = /^---[ \t]*\r?\n/.exec(text)
  if (!header) return { title: stem, content: text }

  const remainder = text.slice(header[0].length)
  const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(remainder)
  if (!closing) return { title: stem, content: text }

  try {
    // Treat scalars as text so legacy titles such as "true" and "042" stay intact.
    const meta: unknown = parse(remainder.slice(0, closing.index), { schema: 'failsafe', maxAliasCount: 0 })
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return { title: stem, content: text }
    const fields = meta as Record<string, unknown>
    const order = typeof fields.sortOrder === 'string' && fields.sortOrder.trim() ? Number(fields.sortOrder) : NaN
    return {
      id: typeof fields.id === 'string' ? fields.id : undefined,
      title: asText(fields.title, stem),
      category: asText(fields.category),
      tags: Array.isArray(fields.tags) ? fields.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      isPinned: fields.pinned === 'true',
      isFavorite: fields.favorite === 'true',
      createdAt: asText(fields.createdAt),
      updatedAt: asText(fields.updatedAt),
      isDeleted: fields.deleted === 'true',
      deletedAt: asText(fields.deletedAt),
      sortOrder: Number.isFinite(order) ? order : undefined,
      parentId: asText(fields.parentId) || undefined,
      content: remainder.slice(closing.index + closing[0].length).replace(/^\r?\n/, ''),
    }
  } catch {
    // Leave malformed frontmatter in the body so importing cannot discard its text.
    return { title: stem, content: text }
  }
}

export function writeMarkdownNote(note: Note): string {
  const metadata = {
    id: note.id,
    title: note.title,
    category: note.category,
    tags: note.tags,
    pinned: note.isPinned,
    favorite: note.isFavorite,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    ...(note.isDeleted ? { deleted: true, deletedAt: note.deletedAt } : {}),
    ...(note.sortOrder === undefined ? {} : { sortOrder: note.sortOrder }),
    ...(note.parentId ? { parentId: note.parentId } : {}),
  }
  return `---\n${stringify(metadata, { lineWidth: 0 })}---\n\n${note.content}`
}

export function prepareImportedNotes(items: readonly Partial<Note>[]): Note[] {
  const ids = new Map<string, string>()
  for (const item of items) {
    if (item && typeof item.id === 'string' && item.id && !ids.has(item.id)) {
      ids.set(item.id, isNoteId(item.id) ? item.id : newId())
    }
  }
  return items.filter(item => item && typeof item === 'object').map(item => {
    const id = (item.id && ids.get(item.id)) || newId()
    const parentId = item.parentId && (ids.get(item.parentId) ?? item.parentId)
    return normalizeNote({ ...item, parentId }, id)
  })
}
