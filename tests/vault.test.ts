import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createBrowserVault } from '../src/data/vault-backend'
import { normalizeNote, readMarkdownNote, writeMarkdownNote } from '../src/data/note-format'
import { useNotesStore } from '../src/stores/notes'
import { readBackupFile, type ImportResult } from '../src/utils/dataio'

const base = normalizeNote({ title: '原始笔记', content: '  Markdown 正文\n' }, 'original')

test('Markdown keeps literal text, sorting, trash, and hierarchy through export and import', () => {
  const note = normalizeNote({ ...base, title: '他说 "你好"\\', tags: ['a,b', '双词 标签', 'true'],
    category: '工作/项目', parentId: 'parent', sortOrder: 4, isDeleted: true, deletedAt: base.createdAt }, base.id)
  const readBack = readMarkdownNote('original.md', writeMarkdownNote(note))
  assert.deepEqual(normalizeNote(readBack, base.id), note)
  const legacy = readMarkdownNote('old.md', '\uFEFF---\r\nid: old\r\ntitle: 042\r\ntags: [true, "a,b"]\r\n---\r\n\r\n第一行\r\n')
  assert.equal(legacy.title, '042')
  assert.deepEqual(legacy.tags, ['true', 'a,b'])
  assert.equal(legacy.content, '第一行\r\n')
  const broken = '---\ntags: [broken\n---\n正文'
  assert.equal(readMarkdownNote('draft.md', broken).content, broken)

  const picked: ImportResult = { notes: [], tasks: [], taskRecords: [], todos: [], failed: [] }
  readBackupFile('678', '# 安卓下载的笔记\n\n正文', picked, true)
  assert.equal(picked.notes[0]?.title, '安卓下载的笔记')
})

before(() => {
  const cache = new Map<string, string>([['omega-notes', JSON.stringify([base])]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => cache.get(key) ?? null,
      setItem: (key: string, value: string) => cache.set(key, value),
    },
  })
})

test('legacy browser migration is idempotent, and a fresh store retains data and restores backups', async () => {
  setActivePinia(createPinia())
  const notes = useNotesStore()
  await notes.init()
  assert.equal(notes.notes.length, 1)
  await notes.reorderNotes([base.id])
  await notes.deleteNote(base.id)
  const deleted = { ...notes.trashNotes[0]! }
  assert.equal(deleted.sortOrder, 0)

  setActivePinia(createPinia())
  const reopened = useNotesStore()
  await reopened.init()
  assert.equal(reopened.trashNotes[0]?.id, base.id)
  await reopened.permanentlyDelete(base.id)
  assert.equal(await reopened.importBatch([deleted]), 1)
  assert.deepEqual(reopened.trashNotes[0], deleted)
  assert.equal(await reopened.importBatch([deleted]), 0)

  await reopened.resetLocalNotes()
  setActivePinia(createPinia())
  const empty = useNotesStore()
  await empty.init()
  assert.equal(empty.notes.length, 0)
  assert.ok(localStorage.getItem('omega-notes'))
})

test('stale writers cannot overwrite a newer commit in IndexedDB', async () => {
  const a = createBrowserVault('omega-vault-concurrency-test')
  const b = createBrowserVault('omega-vault-concurrency-test')
  const { generation } = await a.read()
  const common = { expectedGeneration: generation, binding: null, legacyImported: true, records: [] }
  assert.equal(await b.commit(common), true)
  assert.equal(await a.commit(common), false)
  assert.equal((await a.read()).generation, generation + 1)
})
