import type { Note } from '../types'
import { newId, normalizeNote } from './note-format'

export interface CloudBinding {
  url: string
  userId: string
}

export interface VaultRecord {
  id: string
  note: Note | null
  revision: string
  baseRevision: string | null
}

export interface VaultMeta {
  generation: number
  legacyImported: boolean
  binding: CloudBinding | null
}

export interface VaultSnapshot extends VaultMeta {
  records: VaultRecord[]
}

export interface VaultCommit {
  expectedGeneration: number
  records: VaultRecord[]
  binding: CloudBinding | null
  legacyImported: boolean
  reset?: boolean
}

export interface VaultBackend {
  read(): Promise<VaultSnapshot>
  commit(change: VaultCommit): Promise<boolean>
  subscribe(onChange: (generation: number) => void): Promise<() => void>
}

export const emptyVault: VaultMeta = { generation: 0, legacyImported: false, binding: null }

export function changedRecord(note: Note | null, previous: VaultRecord | undefined): VaultRecord {
  const id = note?.id || previous?.id
  if (!id) throw new Error('缺少笔记 ID')
  return { id, note, revision: newId(), baseRevision: previous?.baseRevision ?? null }
}

export function makeConflictCopy(note: Note): Note {
  const id = newId()
  const time = new Date().toISOString()
  return normalizeNote({
    ...note,
    title: `${note.title || '未命名笔记'}（冲突副本）`,
    tags: [...new Set([...note.tags, '同步冲突'])],
    parentId: undefined,
    isDeleted: false,
    deletedAt: undefined,
    sortOrder: undefined,
    isPinned: false,
    createdAt: time,
    updatedAt: time,
  }, id)
}
