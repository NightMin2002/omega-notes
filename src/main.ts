import './assets/styles/variables.css'
import './assets/styles/reset.css'
import './assets/styles/reading-themes.css'
import './assets/styles/editor-themes.css'
import 'katex/dist/katex.min.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import router from './router'
import { useNotesStore } from './stores/notes'
import { useSettingsStore } from './stores/settings'
import { useTasksStore } from './stores/tasks'
import { useTodosStore } from './stores/todos'
import { useUpdaterStore } from './stores/updater'
import { useSyncStore } from './stores/sync'
import { registerGlobalShortcuts } from './utils/shortcuts'
import { startScheduler } from './utils/scheduler'
import { isTauri } from './utils/storage'
import { initGlobalTooltips } from './utils/tooltip'
import { isMobileRoutePath, shouldAutoUseMobileMode } from './composables/useAppMode'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

app.mount('#app')

// 初始化真正的全域无裁剪 JS Tooltip
initGlobalTooltips()

// ─── 悬挂窗口路由跳转 ───
// Rust open_popout 通过 ?popout_route=/popout/tasks 传递目标路由
const urlParams = new URLSearchParams(window.location.search)
const popoutRoute = urlParams.get('popout_route')
if (popoutRoute) {
  router.replace(popoutRoute)
}

const initialHashPath = window.location.hash.replace(/^#/, '').split('?')[0] || '/'
const isInitialMobileMode = !popoutRoute && (
  isMobileRoutePath(initialHashPath) ||
  shouldAutoUseMobileMode()
)

// 挂载后异步初始化
const settingsStore = useSettingsStore()
settingsStore.init()

const notesStore = useNotesStore()
void notesStore.init().then(() => {
  if (!popoutRoute) return notesStore.autoCleanTrash(settingsStore.trashAutoCleanDays)
}).catch(() => { /* The app displays the local storage error. */ })

if (!popoutRoute) void useSyncStore().start()

const tasksStore = useTasksStore()
if (!isInitialMobileMode) tasksStore.init()

const todosStore = useTodosStore()
todosStore.init()

if (!isInitialMobileMode) {
  registerGlobalShortcuts(router)
}
if (!popoutRoute && !isInitialMobileMode) {
  startScheduler()
}

// ─── 默认启动桌面微件 ───
if (isTauri() && !popoutRoute && !isInitialMobileMode && settingsStore.autoLaunchWidget) {
  // 延迟 2 秒，确保主窗口渲染+初始化完毕后再打开悬浮窗
  setTimeout(async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('open_popout', { kind: 'progress' })
    } catch (e) {
      console.warn('[Omega] 自动启动桌面微件失败:', e)
    }
  }, 2000)
}

// ─── 自动更新检查 ───
if (isTauri() && !popoutRoute && !isInitialMobileMode) {
  const updaterStore = useUpdaterStore()
  // 延迟 5 秒首次检查，避免与启动加载竞争
  setTimeout(() => updaterStore.checkForUpdates(true), 5000)
  // 每 4 小时定时巡检
  setInterval(() => updaterStore.checkForUpdates(true), 4 * 60 * 60 * 1000)
}

// ─── 全局禁用浏览器原生右键菜单 ───
document.addEventListener('contextmenu', (e) => {
  if (isInitialMobileMode) return
  // 输入框/文本域保留右键（复制粘贴需要）
  const tag = (e.target as HTMLElement).tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  e.preventDefault()
}, true)

// ─── 全局拦截外部链接 ───
// 防止任何外部 URL 在 WebView 内导航，统一用系统浏览器打开
import { openUrl } from '@tauri-apps/plugin-opener'
document.addEventListener('click', (e) => {
  const anchor = e.target instanceof Element ? e.target.closest('a') : null
  if (!anchor) return
  const href = anchor.getAttribute('href') || anchor.href
  if (isTauri() && href && /^https?:\/\//i.test(href)) {
    e.preventDefault()
    e.stopPropagation()
    openUrl(href).catch((err) => {
      console.error('[Omega] openUrl failed:', err, '→ fallback window.open')
      window.open(href, '_blank')
    })
  }
}, true) // capture phase，确保在任何组件之前拦截
