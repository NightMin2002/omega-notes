/**
 * Ω Notes V2 — 笔记 Store
 * 管理笔记的 CRUD、分类、收藏、最近打开
 * 桌面和 Android 使用 SQLite。浏览器使用 IndexedDB。
 */
import { defineStore } from 'pinia'
import { ref, computed, shallowRef } from 'vue'
import { createVaultBackend, migrateLegacyNotes } from '../data/vault-backend'
import { newId, normalizeNote, prepareImportedNotes } from '../data/note-format'
import { changedRecord, emptyVault, makeConflictCopy, type CloudBinding, type VaultRecord, type VaultSnapshot } from '../data/vault-types'
import type { Note, FolderNode } from '@/types'

// re-export 保持向后兼容（已有 import { Note } from '@/stores/notes' 的文件无需改动）
export type { Note, FolderNode }

const RECENT_KEY = 'omega-recent-notes'
const RECENT_MAX = 20
const CUSTOM_CATEGORIES_KEY = 'omega-custom-categories'

interface VaultEdit<T> {
  value: T
  records?: VaultRecord[]
  binding?: CloudBinding
  reset?: boolean
}

function addCategoryPathAndParents(target: Set<string>, category: string) {
  const parts = category
    .split('/')
    .map(part => part.trim())
    .filter(Boolean)

  for (let i = 1; i <= parts.length; i++) {
    target.add(parts.slice(0, i).join('/'))
  }
}

export const useNotesStore = defineStore('notes', () => {
  const vault = shallowRef<VaultSnapshot>({ ...emptyVault, records: [] })
  const recordMap = computed(() => new Map(vault.value.records.map(record => [record.id, record])))
  const notes = computed(() => vault.value.records.flatMap(record => record.note ? [record.note] : []))
  const pendingSyncCount = computed(() => vault.value.records.filter(record => record.revision !== record.baseRevision).length)
  const binding = computed(() => vault.value.binding)
  const storageError = ref('')
  const currentCategory = ref<string>('all')
  const searchQuery = ref<string>('')
  const isLoading = ref(true)
  const recentIds = ref<string[]>([])
  const draggingNoteId = ref<string | null>(null)

  /** 用户手动创建的分类（笔记保存前就可见） */
  const customCategories = ref<string[]>(
    (() => {
      try {
        const raw = localStorage.getItem(CUSTOM_CATEGORIES_KEY)
        return raw ? JSON.parse(raw) : []
      } catch { return [] }
    })()
  )

  /** ID → Note 映射表（O(1) 查找） */
  const noteMap = computed(() => {
    const map = new Map<string, Note>()
    for (const n of notes.value) map.set(n.id, n)
    return map
  })

  const backend = createVaultBackend()
  let initialized = false
  let migration: Promise<void> | undefined
  let subscribed = false
  let writeQueue = Promise.resolve()

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = writeQueue.then(work)
    writeQueue = result.then(() => undefined, () => undefined)
    return result
  }

  function describeError(error: unknown) {
    return error instanceof Error ? error.message : String(error)
  }

  async function initialize() {
    try {
      try {
        const raw = localStorage.getItem(RECENT_KEY)
        recentIds.value = raw ? JSON.parse(raw) : []
      } catch {
        recentIds.value = []
      }

      if (!subscribed) {
        await backend.subscribe(generation => {
          void enqueue(async () => {
            if (generation <= vault.value.generation) return
            vault.value = await backend.read()
          }).catch(error => { storageError.value = `无法读取笔记。${describeError(error)}` })
        })
        subscribed = true
      }
      await migrateLegacyNotes(backend)
      vault.value = await backend.read()
      storageError.value = ''
      initialized = true
    } catch (e) {
      storageError.value = `无法打开笔记库。${describeError(e)}`
      throw e
    } finally {
      isLoading.value = false
    }
  }

  function init() {
    if (initialized) return Promise.resolve()
    if (!migration) {
      isLoading.value = true
      migration = initialize().finally(() => { migration = undefined })
    }
    return migration
  }

  function editVault<T>(edit: (snapshot: VaultSnapshot) => VaultEdit<T>): Promise<T> {
    return enqueue(async () => {
      try {
        await init()
        for (let attempt = 0; attempt < 5; attempt++) {
          const current = vault.value
          const plan = edit(current)
          const records = plan.records ?? []
          if (!records.length && !plan.binding && !plan.reset) return plan.value
          const nextBinding = plan.reset ? null : plan.binding ?? current.binding
          const committed = await backend.commit({
            expectedGeneration: current.generation,
            legacyImported: true,
            binding: nextBinding,
            records,
            reset: plan.reset,
          })
          if (!committed) {
            vault.value = await backend.read()
            continue
          }
          const next = new Map(plan.reset ? [] : recordMap.value)
          for (const record of records) next.set(record.id, record)
          vault.value = {
            ...current, generation: current.generation + 1, binding: nextBinding, records: [...next.values()],
          }
          storageError.value = ''
          return plan.value
        }
        throw new Error('笔记库正在被其他窗口修改，请重试')
      } catch (error) {
        storageError.value = `无法保存笔记。${describeError(error)}`
        throw error
      }
    })
  }

  function getVaultRecords() {
    return vault.value.records
  }

  function resetLocalNotes() {
    return editVault(() => ({ value: undefined, reset: true }))
  }

  /** 根据设置自动清理过期的已删除笔记 */
  function autoCleanTrash(days: number) {
    if (days <= 0) return Promise.resolve()
    const cutoff = Date.now() - days * 86400000
    return editVault(({ records }) => ({
      value: undefined,
      records: records.filter(({ note }) => note?.isDeleted && note.deletedAt && Date.parse(note.deletedAt) < cutoff)
        .map(record => changedRecord(null, record)),
    }))
  }

  // ─── 计算属性 ───

  /** 未删除的活跃笔记（含子笔记） */
  const allActiveNotes = computed<Note[]>(() =>
    notes.value.filter(n => !n.isDeleted)
  )

  /** 未删除的顶级笔记（不含子笔记，用于列表/分类/统计） */
  const activeNotes = computed<Note[]>(() =>
    allActiveNotes.value.filter(n => !n.parentId)
  )

  /** 获取指定笔记的子笔记列表（按 sortOrder → 创建时间排序） */
  function getChildNotes(parentId: string): Note[] {
    return allActiveNotes.value
      .filter(n => n.parentId === parentId)
      .sort((a, b) => {
        const sa = a.sortOrder ?? Infinity
        const sb = b.sortOrder ?? Infinity
        if (sa !== sb) return sa - sb
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      })
  }

  /** 获取指定笔记的子笔记数量 */
  function getChildCount(parentId: string): number {
    return allActiveNotes.value.filter(n => n.parentId === parentId).length
  }

  const categories = computed<string[]>(() => {
    const set = new Set<string>()
    /* 先加入笔记中已使用的分类 */
    for (const note of activeNotes.value) {
      if (note.category && note.category !== '回收站') set.add(note.category)
    }
    /* 再加入用户手动创建的分类 */
    for (const cat of customCategories.value) {
      set.add(cat)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  })

  /** 添加自定义分类（立即持久化） */
  function addCustomCategory(name: string) {
    const trimmed = name.trim()
    if (!trimmed) return
    if (!customCategories.value.includes(trimmed)) {
      customCategories.value.push(trimmed)
      localStorage.setItem(CUSTOM_CATEGORIES_KEY, JSON.stringify(customCategories.value))
    }
  }

  /** 删除分类：将该分类（及其子分类）下的笔记移到「未分类」，然后移除自定义分类 */
  async function deleteCategory(categoryPath: string) {
    const updatedAt = new Date().toISOString()
    await editVault(({ records }) => ({
      value: undefined,
      records: records.flatMap(record => {
        const note = record.note
        return note && (note.category === categoryPath || note.category.startsWith(`${categoryPath}/`))
          ? [changedRecord({ ...note, category: '未分类', updatedAt }, record)] : []
      }),
    }))
    // 从 customCategories 中移除该分类及其子分类
    customCategories.value = customCategories.value.filter(
      c => c !== categoryPath && !c.startsWith(categoryPath + '/')
    )
    localStorage.setItem(CUSTOM_CATEGORIES_KEY, JSON.stringify(customCategories.value))
  }

  /** 从分类路径构建文件夹树 */
  const categoryTree = computed<FolderNode[]>(() => {
    /* 统计每个精确路径的直接笔记数 */
    const countMap = new Map<string, number>()
    for (const note of activeNotes.value) {
      const cat = note.category || '未分类'
      countMap.set(cat, (countMap.get(cat) || 0) + 1)
    }

    /* 收集所有路径（含中间路径 + 手动创建但暂未保存笔记的分类） */
    const allPaths = new Set<string>()
    for (const cat of countMap.keys()) {
      addCategoryPathAndParents(allPaths, cat)
    }
    for (const cat of customCategories.value) {
      addCategoryPathAndParents(allPaths, cat)
    }

    /* 构建树 */
    function buildChildren(parentPath: string): FolderNode[] {
      const children: FolderNode[] = []
      for (const path of allPaths) {
        const parts = path.split('/')
        const parentParts = parentPath ? parentPath.split('/') : []

        /* 只要直接子级 */
        if (parts.length !== parentParts.length + 1) continue
        if (parentPath && !path.startsWith(parentPath + '/')) continue
        if (!parentPath && parts.length !== 1) continue

        const directCount = countMap.get(path) || 0
        const node: FolderNode = {
          name: parts[parts.length - 1]!,
          fullPath: path,
          count: directCount,
          totalCount: 0,
          children: buildChildren(path),
        }
        /* 总数 = 直接 + 所有子级总数 */
        node.totalCount = directCount + node.children.reduce((s, c) => s + c.totalCount, 0)
        children.push(node)
      }
      return children.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
    }

    return buildChildren('')
  })

  const filteredNotes = computed<Note[]>(() => {
    let result = activeNotes.value

    // 按分类过滤
    if (currentCategory.value !== 'all') {
      result = result.filter(n =>
        n.category === currentCategory.value ||
        n.category.startsWith(currentCategory.value + '/')
      )
    }

    // 按搜索过滤
    if (searchQuery.value.trim()) {
      const q = searchQuery.value.toLowerCase()
      result = result.filter(n =>
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.tags.some(t => t.toLowerCase().includes(q))
      )
    }

    // 排序：置顶 > sortOrder > 时间倒序（用新数组以触发 computed 响应性）
    return [...result].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
      const sa = a.sortOrder ?? Infinity
      const sb = b.sortOrder ?? Infinity
      if (sa !== sb) return sa - sb
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    })
  })

  const totalCount = computed(() => activeNotes.value.length)
  const pinnedCount = computed(() => activeNotes.value.filter(n => n.isPinned).length)
  const favoriteCount = computed(() => activeNotes.value.filter(n => n.isFavorite).length)

  /** 回收站笔记（按删除时间倒序） */
  const trashNotes = computed<Note[]>(() =>
    notes.value
      .filter(n => n.isDeleted)
      .sort((a, b) => new Date(b.deletedAt || 0).getTime() - new Date(a.deletedAt || 0).getTime())
  )

  const trashCount = computed(() => trashNotes.value.length)

  /** 全部标签（按使用频率降序） */
  const allTags = computed<{ name: string; count: number }[]>(() => {
    const map = new Map<string, number>()
    for (const note of activeNotes.value) {
      for (const tag of note.tags) {
        map.set(tag, (map.get(tag) || 0) + 1)
      }
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
  })

  const favoriteNotes = computed<Note[]>(() =>
    activeNotes.value
      .filter(n => n.isFavorite)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  )

  const recentNotes = computed<Note[]>(() => {
    const result: Note[] = []
    for (const id of recentIds.value) {
      const note = noteMap.value.get(id)
      if (note) result.push(note)
    }
    return result
  })

  // ─── Actions ───
  function addNote(data: Partial<Note>): Promise<Note> {
    const note = normalizeNote(data, newId())
    return editVault(() => ({ value: note, records: [changedRecord(note, undefined)] }))
  }

  const editableFields = ['title', 'content', 'category', 'tags'] as const
  function sameValue(a: unknown, b: unknown) {
    return a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]))
  }

  function updateNote(id: string, updates: Partial<Note>, base?: Note): Promise<Note | undefined> {
    const patch = { ...updates }
    if (base) {
      for (const field of editableFields) {
        if (sameValue(patch[field], base[field])) delete patch[field]
      }
    }
    return editVault(() => {
      const previous = recordMap.value.get(id)
      const current = previous?.note
      if (!Object.keys(patch).length) return { value: current ?? undefined }
      if (base && (!current || current.isDeleted || editableFields.some(field =>
        field in patch && !sameValue(current[field], base[field]) && !sameValue(current[field], patch[field])
      ))) {
        const copy = makeConflictCopy({ ...base, ...patch })
        return { value: copy, records: [changedRecord(copy, undefined)] }
      }
      if (!current) return { value: undefined }
      const note = normalizeNote({ ...current, ...patch, updatedAt: new Date().toISOString() }, id)
      return { value: note, records: [changedRecord(note, previous)] }
    })
  }

  async function deleteNote(id: string) {
    const deletedAt = new Date().toISOString()
    const ids = await editVault(({ records }) => {
      const parent = recordMap.value.get(id)?.note
      if (!parent || parent.isDeleted) return { value: [] as string[] }
      const affected = records.filter(({ note }) => note && !note.isDeleted && (
        note.id === id || (!parent.parentId && note.parentId === id)
      ))
      return {
        value: affected.map(record => record.id),
        records: affected.map(record => changedRecord({ ...record.note!, isDeleted: true, deletedAt, updatedAt: deletedAt }, record)),
      }
    })
    const removed = new Set(ids)
    recentIds.value = recentIds.value.filter(rid => !removed.has(rid))
    persistRecent()
  }

  function restoreNote(id: string) {
    return editVault(({ records }) => {
      const parent = recordMap.value.get(id)?.note
      if (!parent?.isDeleted) return { value: undefined }
      const updatedAt = new Date().toISOString()
      return {
        value: undefined,
        records: records.flatMap(record => {
          const note = record.note
          if (!note?.isDeleted || (note.id !== id && (
            parent.parentId || note.parentId !== id || note.deletedAt !== parent.deletedAt
          ))) return []
          return [changedRecord(normalizeNote({ ...note, isDeleted: false, updatedAt }, note.id), record)]
        }),
      }
    })
  }

  function permanentlyDelete(id: string) {
    return editVault(({ records }) => ({
      value: undefined,
      records: records.filter(({ note }) => note?.id === id || note?.parentId === id)
        .map(record => changedRecord(null, record)),
    }))
  }

  function emptyTrash() {
    return editVault(({ records }) => ({
      value: undefined,
      records: records.filter(({ note }) => note?.isDeleted).map(record => changedRecord(null, record)),
    }))
  }

  function toggleFlag(id: string, flag: 'isPinned' | 'isFavorite') {
    return editVault(() => {
      const previous = recordMap.value.get(id)
      const note = previous?.note
      return {
        value: undefined,
        records: note && !note.isDeleted ? [changedRecord({ ...note, [flag]: !note[flag] }, previous)] : [],
      }
    })
  }

  function togglePin(id: string) { return toggleFlag(id, 'isPinned') }
  function toggleFavorite(id: string) { return toggleFlag(id, 'isFavorite') }

  function persistRecent() {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recentIds.value))
    } catch (error) {
      console.warn('无法更新最近打开列表', error)
    }
  }

  function recordOpen(id: string) {
    recentIds.value = [id, ...recentIds.value.filter(rid => rid !== id)].slice(0, RECENT_MAX)
    persistRecent()
  }

  function getNoteById(id: string): Note | undefined {
    return noteMap.value.get(id)
  }

  function findNoteByTitle(title: string): Note | undefined {
    const t = title.toLowerCase()
    return allActiveNotes.value.find(note => note.title.toLowerCase() === t)
  }

  /** 获取引用指定笔记的所有反向链接（兼容 Milkdown 转义括号） */
  function getBacklinks(noteId: string): Note[] {
    const note = noteMap.value.get(noteId)
    if (!note || !note.title) return []
    const title = note.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    /* 匹配 [[title]] 或 \[\[title\]\] */
    const re = new RegExp(`\\\\?\\[\\\\?\\[${title}\\\\?\\]\\\\?\\]`)
    return allActiveNotes.value.filter(n =>
      n.id !== noteId && re.test(n.content)
    )
  }

  /** 合并备份时保留回收站、排序和父子关系。显式导入可以恢复已永久删除的笔记。 */
  function importBatch(items: Partial<Note>[]): Promise<number> {
    const incoming = prepareImportedNotes(items)
    return editVault(({ records }) => {
      const previous = new Map(records.map(record => [record.id, record]))
      const existing = new Set(records.filter(record => record.note).map(record => record.id))
      const additions: VaultRecord[] = []
      for (const note of incoming) {
        if (existing.has(note.id)) continue
        existing.add(note.id)
        additions.push(changedRecord(note, previous.get(note.id)))
      }
      return { value: additions.length, records: additions }
    })
  }

  function reorderNotes(orderedIds: string[]) {
    return editVault(() => ({
      value: undefined,
      records: orderedIds.flatMap((id, sortOrder) => {
        const previous = recordMap.value.get(id)
        const note = previous?.note
        return note && note.sortOrder !== sortOrder ? [changedRecord({ ...note, sortOrder }, previous)] : []
      }),
    }))
  }

  function moveNoteToCategory(id: string, category: string) {
    return editVault(() => {
      const previous = recordMap.value.get(id)
      const note = previous?.note
      return {
        value: undefined,
        records: note && note.category !== category
          ? [changedRecord({ ...note, category, updatedAt: new Date().toISOString() }, previous)] : [],
      }
    })
  }

  return {
    notes,
    activeNotes,
    allActiveNotes,
    currentCategory,
    searchQuery,
    isLoading,
    draggingNoteId,
    categories,
    categoryTree,
    filteredNotes,
    totalCount,
    pinnedCount,
    favoriteCount,
    trashNotes,
    trashCount,
    allTags,
    favoriteNotes,
    recentNotes,
    recentIds,
    init,
    storageError,
    pendingSyncCount,
    binding,
    autoCleanTrash,
    getVaultRecords,
    editVault,
    resetLocalNotes,
    addNote,
    updateNote,
    deleteNote,
    restoreNote,
    permanentlyDelete,
    emptyTrash,
    togglePin,
    toggleFavorite,
    recordOpen,
    getNoteById,
    findNoteByTitle,
    getBacklinks,
    importBatch,
    reorderNotes,
    moveNoteToCategory,
    addCustomCategory,
    deleteCategory,
    getChildNotes,
    getChildCount,
  }
})
