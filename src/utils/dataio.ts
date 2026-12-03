import type { DailyRecord, DailyTask, ExportPayload, Note, TodoItem } from '../types'
import { readMarkdownNote, writeMarkdownNote } from '../data/note-format'
import { isTauri } from './storage'

async function saveExport(name: string, extension: string, content: string | Uint8Array<ArrayBuffer>, mime: string) {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const { writeTextFile, writeFile } = await import('@tauri-apps/plugin-fs')
    const path = await save({ defaultPath: name, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })
    if (!path) return false
    if (typeof content === 'string') await writeTextFile(path, content)
    else await writeFile(path, content)
    return true
  }

  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
  return true
}

function backupName(extension: string) {
  return `omega-notes-${new Date().toISOString().slice(0, 10)}.${extension}`
}

export function exportNotesAsJson(notes: Note[], tasks: DailyTask[], taskRecords: DailyRecord[], todos: TodoItem[]) {
  const payload: ExportPayload = {
    version: 3, exportedAt: new Date().toISOString(), noteCount: notes.length, notes, tasks, taskRecords, todos,
  }
  return saveExport(backupName('json'), 'json', JSON.stringify(payload, null, 2), 'application/json')
}

export async function exportNotesAsMarkdown(notes: Note[]) {
  const { zip, strToU8 } = await import('fflate')
  const files = Object.fromEntries(notes.map(note => [`${note.id}.md`, strToU8(writeMarkdownNote(note))]))
  const data = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    zip(files, (error, result) => error ? reject(error) : resolve(new Uint8Array(result)))
  })
  return saveExport(backupName('zip'), 'zip', data, 'application/zip')
}

export interface ImportResult {
  notes: Partial<Note>[]
  tasks: DailyTask[]
  taskRecords: DailyRecord[]
  todos: TodoItem[]
  failed: string[]
}

export function readBackupFile(name: string, text: string, result: ImportResult, opaqueName = false) {
  if (/\.(?:md|markdown)$/i.test(name) || (opaqueName && !name.includes('.') && !/^\s*[[{]/.test(text))) {
    const filename = opaqueName && !name.includes('.') ? `${/^#[ \t]+(.+)$/m.exec(text)?.[1] || '导入的笔记'}.md` : name.replace(/\.markdown$/i, '.md')
    result.notes.push(readMarkdownNote(filename, text))
    return
  }
  // Android content providers may return URIs without the original file extension.
  const payload = JSON.parse(text.replace(/^\uFEFF/, '')) as Partial<ExportPayload> | null
  if (!payload || !Array.isArray(payload.notes)) throw new Error('不是 Ω Notes 的备份文件')
  result.notes.push(...payload.notes)
  if (Array.isArray(payload.tasks)) result.tasks.push(...payload.tasks)
  if (Array.isArray(payload.taskRecords)) result.taskRecords.push(...payload.taskRecords)
  if (Array.isArray(payload.todos)) result.todos.push(...payload.todos)
}

function readPickedFiles(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,.md,.markdown'
    input.multiple = true
    input.onchange = () => resolve(Array.from(input.files ?? []))
    input.addEventListener('cancel', () => resolve([]), { once: true })
    input.click()
  })
}

export function wasPickerCancelled(error: unknown): boolean {
  return /file picker cancelled/i.test(String(error))
}

export async function importNotesFromFiles(): Promise<ImportResult | null> {
  const result: ImportResult = { notes: [], tasks: [], taskRecords: [], todos: [], failed: [] }
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const { readTextFile } = await import('@tauri-apps/plugin-fs')
    const selected = await open({ multiple: true, filters: [{ name: '笔记文件', extensions: ['json', 'md', 'markdown'] }] })
    if (!selected?.length) return null
    for (const path of selected) {
      let name = path.split(/[\\/]/).pop() || '笔记文件'
      try {
        name = decodeURIComponent(name).split(/[\\/:]/).pop() || name
        readBackupFile(name, await readTextFile(path), result, path.startsWith('content:'))
      } catch {
        result.failed.push(name)
      }
    }
    return result
  }
  const files = await readPickedFiles()
  if (!files.length) return null
  for (const file of files) {
    try { readBackupFile(file.name, await file.text(), result) }
    catch { result.failed.push(file.name) }
  }
  return result
}
