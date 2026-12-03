import { ref } from 'vue'
import { useNotesStore } from '../stores/notes'
import { useTasksStore } from '../stores/tasks'
import { useTodosStore } from '../stores/todos'
import { exportNotesAsJson, exportNotesAsMarkdown, importNotesFromFiles, wasPickerCancelled } from '../utils/dataio'

export function useBackupActions() {
  const notes = useNotesStore()
  const tasks = useTasksStore()
  const todos = useTodosStore()
  const busy = ref(false)
  const backupMessage = ref('')

  async function execute(action: () => Promise<void>) {
    if (busy.value) return
    busy.value = true
    backupMessage.value = ''
    try {
      await notes.init()
      await action()
    } catch (error) {
      if (!wasPickerCancelled(error)) {
        backupMessage.value = `备份操作失败。${error instanceof Error ? error.message : String(error)}`
      }
    } finally {
      busy.value = false
    }
  }

  function exportBackup() {
    return execute(async () => {
      if (await exportNotesAsJson(notes.notes, tasks.tasks, tasks.records, todos.todos)) backupMessage.value = '备份已导出。'
    })
  }

  function exportMarkdown() {
    return execute(async () => {
      if (!notes.notes.length) {
        backupMessage.value = '当前没有可导出的笔记。'
      } else if (await exportNotesAsMarkdown(notes.notes)) backupMessage.value = 'Markdown 压缩包已导出。'
    })
  }

  function importBackup() {
    return execute(async () => {
      const data = await importNotesFromFiles()
      if (!data) return
      const noteCount = await notes.importBatch(data.notes)
      const taskCount = tasks.importTasks(data.tasks, data.taskRecords)
      const todoCount = todos.importTodos(data.todos)
      const counts = [[noteCount, '篇笔记'], [taskCount, '项任务'], [todoCount, '项待办']] as const
      const imported = counts.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`)
      backupMessage.value = imported.length ? `已导入 ${imported.join('、')}。` : '没有新增条目。'
      if (data.failed.length) backupMessage.value += ` ${data.failed.length} 个文件无法读取。`
    })
  }

  return { busy, backupMessage, exportBackup, exportMarkdown, importBackup }
}
