import type { Note } from '../types'
import { changedRecord, makeConflictCopy, type VaultRecord } from './vault-types'

export interface RemoteRevision { id: string; revision: string }
export interface RemoteNote extends RemoteRevision { note: Note | null }

export interface CloudNotes {
  list(): Promise<RemoteRevision[]>
  read(ids: string[]): Promise<RemoteNote[]>
  write(record: VaultRecord): Promise<boolean>
}

export interface SyncVault {
  getRecords(): VaultRecord[]
  edit<T>(reducer: (records: VaultRecord[]) => { value: T; records: VaultRecord[] }): Promise<T>
}

function pending(record: VaultRecord): boolean {
  return record.revision !== record.baseRevision
}

interface IncomingNote { remote: RemoteNote; seenBase: string | null }

function mergeIncoming(vault: SyncVault, incoming: IncomingNote[]): Promise<number> {
  return vault.edit(records => {
    const local = new Map(records.map(record => [record.id, record]))
    const changes: VaultRecord[] = []
    let conflicts = 0
    for (const { remote, seenBase } of incoming) {
      const previous = local.get(remote.id)
      if (previous?.baseRevision === remote.revision) continue
      if (previous && previous.baseRevision !== seenBase && previous.revision !== remote.revision) continue

      if (previous && pending(previous) && previous.revision !== remote.revision &&
        JSON.stringify(previous.note) !== JSON.stringify(remote.note)) {
        conflicts++
        // If the local record is a tombstone, keep the concurrent remote edit visible.
        if (previous.note) changes.push(changedRecord(makeConflictCopy(previous.note), undefined))
      }
      changes.push({ ...remote, baseRevision: remote.revision })
    }
    return { value: conflicts, records: changes }
  })
}

function acknowledgeWrites(vault: SyncVault, sent: VaultRecord[]) {
  return vault.edit(records => {
    const local = new Map(records.map(record => [record.id, record]))
    return {
      value: undefined,
      records: sent.flatMap(record => {
        const current = local.get(record.id)
        return current && current.baseRevision === record.baseRevision
          ? [{ ...current, baseRevision: record.revision }] : []
      }),
    }
  })
}

export async function syncNotes(vault: SyncVault, cloud: CloudNotes): Promise<{ conflicts: number }> {
  const local = new Map(vault.getRecords().map(record => [record.id, record]))
  const summaries = await cloud.list()
  const changed = summaries.filter(remote => remote.revision !== local.get(remote.id)?.baseRevision)
  let conflicts = 0
  for (let index = 0; index < changed.length; index += 12) {
    const ids = changed.slice(index, index + 12).map(remote => remote.id)
    const incoming = await cloud.read(ids)
    conflicts += await mergeIncoming(vault, incoming.map(remote => ({ remote, seenBase: local.get(remote.id)?.baseRevision ?? null })))
  }

  const queued = vault.getRecords().filter(pending)
  let failure: unknown
  for (let index = 0; index < queued.length; index += 4) {
    const batch = queued.slice(index, index + 4)
    const results = await Promise.allSettled(batch.map(record => cloud.write(record)))
    const accepted: VaultRecord[] = []
    const raced = new Map<string, VaultRecord>()
    for (const [at, result] of results.entries()) {
      const record = batch[at]!
      if (result.status === 'rejected') failure ??= result.reason
      else if (result.value) accepted.push(record)
      else raced.set(record.id, record)
    }
    if (accepted.length) await acknowledgeWrites(vault, accepted)
    if (raced.size) {
      const incoming = await cloud.read([...raced.keys()])
      conflicts += await mergeIncoming(vault, incoming.map(remote => ({ remote, seenBase: raced.get(remote.id)?.baseRevision ?? null })))
      if (incoming.length < raced.size) failure ??= new Error('云端缺少已同步的记录，本机版本仍已保留。')
    }
    if (failure) break
  }
  if (failure) throw failure
  return { conflicts }
}
