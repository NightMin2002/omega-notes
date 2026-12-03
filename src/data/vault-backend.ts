import { openDB, type DBSchema } from 'idb'
import type { Note } from '../types'
import { isNoteId, prepareImportedNotes, readMarkdownNote } from './note-format'
import { changedRecord, emptyVault, type VaultBackend, type VaultMeta, type VaultRecord } from './vault-types'
import { isTauri } from '../utils/storage'

const CHANGE_EVENT = 'omega-vault-changed'
const LEGACY_KEY = 'omega-notes'

interface BrowserVault extends DBSchema {
  records: { key: string; value: VaultRecord }
  meta: { key: string; value: VaultMeta }
}

export function createBrowserVault(name = 'omega-notes-vault'): VaultBackend {
  const db = openDB<BrowserVault>(name, 1, {
    upgrade(database) {
      database.createObjectStore('records', { keyPath: 'id' })
      database.createObjectStore('meta')
    },
    blocking(_current, _next, event) {
      (event.target as IDBDatabase | null)?.close()
    },
  })
  const channel = typeof window === 'undefined' || typeof BroadcastChannel === 'undefined'
    ? null
    : new BroadcastChannel(`${name}:${CHANGE_EVENT}`)
  return {
    async read() {
      const tx = (await db).transaction(['meta', 'records'])
      const [meta, records] = await Promise.all([
        tx.objectStore('meta').get('vault'),
        tx.objectStore('records').getAll(),
      ])
      await tx.done
      return { ...(meta ?? emptyVault), records }
    },
    async commit(change) {
      const tx = (await db).transaction(['meta', 'records'], 'readwrite', { durability: 'strict' })
      const meta = tx.objectStore('meta')
      const current = await meta.get('vault') ?? emptyVault
      if (current.generation !== change.expectedGeneration) {
        await tx.done
        return false
      }
      if (current.binding && !change.reset && (
        current.binding.url !== change.binding?.url || current.binding.userId !== change.binding?.userId
      )) {
        await tx.done
        throw new Error('本机笔记已绑定到另一个同步账户')
      }
      const records = tx.objectStore('records')
      const generation = current.generation + 1
      const writes: Promise<unknown>[] = []
      if (change.reset) writes.push(records.clear())
      for (const record of change.records) writes.push(records.put(record))
      writes.push(meta.put({ generation, binding: change.binding, legacyImported: current.legacyImported || change.legacyImported }, 'vault'))
      await Promise.all([...writes, tx.done])
      channel?.postMessage(generation)
      return true
    },
    async subscribe(onChange) {
      const listener = (event: MessageEvent<number>) => onChange(event.data)
      channel?.addEventListener('message', listener)
      return () => channel?.removeEventListener('message', listener)
    },
  }
}

function createNativeVault(): VaultBackend {
  return {
    async read() {
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke('vault_read')
    },
    async commit(change) {
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke('vault_commit', { change })
    },
    async subscribe(onChange) {
      const { listen } = await import('@tauri-apps/api/event')
      return listen<number>(CHANGE_EVENT, event => onChange(event.payload))
    },
  }
}

export function createVaultBackend(): VaultBackend {
  return isTauri() ? createNativeVault() : createBrowserVault()
}

export async function migrateLegacyNotes(backend: VaultBackend): Promise<void> {
  const snapshot = await backend.read()
  if (snapshot.legacyImported) return

  const files = isTauri()
    ? await (await import('@tauri-apps/api/core')).invoke<{ name: string; raw: string }[]>('vault_legacy_files')
    : []
  const diskNotes = files.map(({ name, raw }) => {
    const note = readMarkdownNote(name, raw)
    const stem = name.replace(/\.md$/i, '')
    return { ...note, id: note.id || (isNoteId(stem) ? stem : undefined) }
  })
  const saved = localStorage.getItem(LEGACY_KEY)
  let cached: Partial<Note>[] = []
  if (saved) {
    try {
      const parsed: unknown = JSON.parse(saved)
      if (Array.isArray(parsed)) cached = parsed
      else console.warn('旧版笔记缓存格式无效，原数据已保留')
    } catch {
      console.warn('旧版笔记缓存无法读取，原数据已保留')
    }
  }

  const imported = prepareImportedNotes([...diskNotes, ...cached])
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = attempt === 0 ? snapshot : await backend.read()
    if (current.legacyImported) return
    const seen = new Set(current.records.map(record => record.id))
    const records: VaultRecord[] = []
    for (const note of imported) {
      if (seen.has(note.id)) continue
      records.push(changedRecord(note, undefined))
      seen.add(note.id)
    }
    if (await backend.commit({
      expectedGeneration: current.generation,
      records,
      legacyImported: true,
      binding: current.binding,
    })) return
  }
  throw new Error('暂时无法完成旧版笔记迁移，请重试')
}
