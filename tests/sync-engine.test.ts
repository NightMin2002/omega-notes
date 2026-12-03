import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeNote } from '../src/data/note-format'
import { changedRecord, type VaultRecord } from '../src/data/vault-types'
import { syncNotes, type CloudNotes, type RemoteNote, type SyncVault } from '../src/data/sync-engine'

class Device implements SyncVault {
  private readonly records = new Map<string, VaultRecord>()

  getRecords() { return [...this.records.values()] }
  note(id: string) { return this.records.get(id)?.note }

  write(id: string, content: string | null) {
    const old = this.records.get(id)
    const note = content === null ? null : normalizeNote({ ...old?.note, title: '笔记', content }, id)
    this.records.set(id, changedRecord(note, old))
  }

  async edit<T>(reduce: (records: VaultRecord[]) => { value: T; records: VaultRecord[] }) {
    const change = reduce(this.getRecords())
    for (const record of change.records) this.records.set(record.id, record)
    return change.value
  }
}

function cloudStorage() {
  const records = new Map<string, RemoteNote>()
  const cloud: CloudNotes = {
    async list() { return [...records.values()].map(({ id, revision }) => ({ id, revision })) },
    async read(ids) { return ids.flatMap(id => records.get(id) ?? []) },
    async write(record) {
      const current = records.get(record.id)?.revision ?? null
      if (current === record.revision) return true
      if (current !== record.baseRevision) return false
      records.set(record.id, { id: record.id, revision: record.revision, note: record.note })
      return true
    },
  }
  return cloud
}

test('two devices receive offline edits, preserve concurrent work, and propagate permanent deletion', async () => {
  const cloud = cloudStorage()
  const windows = new Device()
  const android = new Device()
  windows.write('note', '初始内容')
  await syncNotes(windows, cloud)
  await syncNotes(android, cloud)
  assert.equal(android.note('note')?.content, '初始内容')

  windows.write('note', 'Windows 离线修改')
  android.write('note', 'Android 离线修改')
  await syncNotes(android, cloud)
  assert.deepEqual(await syncNotes(windows, cloud), { conflicts: 1 })
  await syncNotes(android, cloud)
  assert.equal(windows.note('note')?.content, 'Android 离线修改')
  assert.ok(android.getRecords().some(record => record.note?.tags.includes('同步冲突') && record.note.content === 'Windows 离线修改'))

  android.write('note', null)
  await syncNotes(android, cloud)
  await syncNotes(windows, cloud)
  assert.equal(windows.note('note'), null)
  assert.equal((await cloud.read(['note']))[0]?.note, null)
})

test('an edit written during an upload remains pending and uploads on the next pass', async () => {
  const cloud = cloudStorage()
  const device = new Device()
  device.write('note', '上传中的内容')
  const write = cloud.write
  cloud.write = async record => {
    device.write(record.id, '上传期间保存的内容')
    return write(record)
  }
  assert.deepEqual(await syncNotes(device, cloud), { conflicts: 0 })
  const pending = device.getRecords()[0]!
  assert.notEqual(pending.baseRevision, pending.revision)
  cloud.write = write
  await syncNotes(device, cloud)
  assert.equal((await cloud.read(['note']))[0]?.note?.content, '上传期间保存的内容')
})

test('cloud write failure leaves local edits available and retryable', async () => {
  const cloud = cloudStorage()
  const device = new Device()
  device.write('note', '离线内容')
  await assert.rejects(syncNotes(device, { ...cloud, async write() { throw Error('offline') } }), /offline/)
  assert.equal(device.note('note')?.content, '离线内容')
  await syncNotes(device, cloud)
  assert.equal((await cloud.read(['note']))[0]?.note?.content, '离线内容')
})
