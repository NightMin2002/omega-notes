<script setup lang="ts">
/**
 * NoteReaderPanel — Explorer 主从布局的 Detail 面板
 * 嵌入式笔记阅读/编辑器，不触发路由跳转
 * 支持子笔记浏览与面包屑导航
 */
import { computed, ref, shallowRef, watch, onMounted, onUnmounted } from 'vue'
import { useNotesStore } from '../stores/notes'
import { useSettingsStore } from '../stores/settings'
import MilkdownEditor from './MilkdownEditor.vue'
import MarkdownRenderer from './MarkdownRenderer.vue'
import EditorToolbar from './EditorToolbar.vue'
import WikiLinkPicker from './WikiLinkPicker.vue'
import SplitEditor from './SplitEditor.vue'
import BacklinksPanel from './BacklinksPanel.vue'
import NoteOutline from './NoteOutline.vue'
import SubNotePanel from './SubNotePanel.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'
import CategoryPicker from './CategoryPicker.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useEditorActions } from '../composables/useEditorActions'
import { useReadingTheme } from '../composables/useReadingTheme'
import { useShortcutsStore } from '../stores/shortcuts'
import { useAppShortcuts } from '../composables/useAppShortcuts'
import type { EditorMode, Note } from '../types'

const props = defineProps<{
  noteId: string
}>()

const emit = defineEmits<{
  navigate: [id: string]
  deleted: []
}>()

const notesStore = useNotesStore()
const settingsStore = useSettingsStore()
const shortcutsStore = useShortcutsStore()
const { matchShortcut, formatKeysForDisplay } = useAppShortcuts()

const saveShortcutKeys = computed(() => {
  const sc = shortcutsStore.getShortcut('app-save-note')
  return (sc && sc.enabled) ? ` (${formatKeysForDisplay(sc.currentKeys).replace(/ \+ /g, '+')})` : ''
})

const isEditing = ref(false)
const saving = ref(false)
const editingBase = shallowRef<Note>()
const editTitle = ref('')
const editContent = ref('')
const editCategory = ref('')
const editTags = ref('')

const editorMode = ref<EditorMode>(settingsStore.defaultEditorMode)
const detailTextareaRef = ref<HTMLTextAreaElement | null>(null)
const editorKey = ref(0)
const milkdownEditorRef = shallowRef<InstanceType<typeof MilkdownEditor> | null>(null)
const readerContentRef = ref<HTMLElement | null>(null)

const { readingTheme } = useReadingTheme()

const {
  insertImageFromFile,
  showLinkPicker,
  linkSearch,
  linkCandidates,
  insertWikiLink,
  toggleLinkPicker,
  showFormatToolbar,
  handleToolbarInsert,
  handleToolbarWrap,
  handlePaste,
} = useEditorActions({
  content: editContent,
  editorMode,
  editorKey,
  textareaRef: detailTextareaRef,
  milkdownRef: milkdownEditorRef,
})

const note = computed(() => notesStore.getNoteById(props.noteId) ?? (editingBase.value?.id === props.noteId ? editingBase.value : undefined))

/* ─── 子笔记支持 ─── */

/** 当前笔记是否为子笔记 */
const isChildNote = computed(() => !!note.value?.parentId)

/** 父笔记（仅当正在查看子笔记时有值） */
const parentNote = computed(() => {
  if (!note.value?.parentId) return null
  return notesStore.getNoteById(note.value.parentId) || null
})

/** SubNotePanel 所需的父 ID */
const subNotePanelParentId = computed(() => {
  if (note.value?.parentId) return note.value.parentId
  return props.noteId || ''
})

/** 当前激活的子笔记 ID */
const activeChildId = computed(() => {
  if (isChildNote.value) return props.noteId
  return null
})

/** 导航到子笔记 */
function navigateToChild(childId: string) {
  notesStore.recordOpen(childId)
  emit('navigate', childId)
}

/** 返回父笔记 */
function navigateToParent() {
  if (parentNote.value) {
    emit('navigate', parentNote.value.id)
  }
}

/** 子笔记创建后导航 */
function handleChildCreated(childId: string) {
  notesStore.recordOpen(childId)
  emit('navigate', childId)
}

/* 切换笔记时退出编辑模式 + 记录打开 */
watch(() => props.noteId, (id) => {
  cancelEdit()
  if (id) notesStore.recordOpen(id)
}, { immediate: true })

function startEdit() {
  if (!note.value) return
  editingBase.value = note.value
  editTitle.value = note.value.title
  editContent.value = note.value.content
  editCategory.value = note.value.category
  editTags.value = note.value.tags.join(' ')
  editorMode.value = 'wysiwyg'
  isEditing.value = true
}

function cancelEdit() {
  isEditing.value = false
  editingBase.value = undefined
}

async function saveEdit() {
  const base = editingBase.value
  if (!base || !editContent.value.trim() || saving.value) return
  saving.value = true
  try {
    const saved = await notesStore.updateNote(base.id, {
      title: editTitle.value.trim(),
      content: editContent.value,
      category: editCategory.value.trim() || '未分类',
      tags: editTags.value === base.tags.join(' ') ? base.tags : editTags.value.trim().split(/\s+/).filter(Boolean),
    }, base)
    cancelEdit()
    if (saved && saved.id !== base.id) emit('navigate', saved.id)
  } finally {
    saving.value = false
  }
}

const showDeleteConfirm = ref(false)
const copySuccess = ref(false)

function handleDelete() {
  showDeleteConfirm.value = true
}

async function confirmDelete() {
  if (!note.value) return
  showDeleteConfirm.value = false
  await notesStore.deleteNote(note.value.id)
  emit('deleted')
}

async function copyContent() {
  if (!note.value) return
  try {
    await navigator.clipboard.writeText(note.value.content)
    copySuccess.value = true
    setTimeout(() => { copySuccess.value = false }, 1500)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = note.value.content
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    copySuccess.value = true
    setTimeout(() => { copySuccess.value = false }, 1500)
  }
}

function togglePin() {
  if (!note.value) return
  notesStore.togglePin(note.value.id)
}

function toggleFavorite() {
  if (!note.value) return
  notesStore.toggleFavorite(note.value.id)
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleString('zh-CN')
}

const backlinks = computed(() => props.noteId ? notesStore.getBacklinks(props.noteId) : [])

/* 保存快捷键 */
function handleGlobalKey(e: KeyboardEvent) {
  if (matchShortcut(e, 'app-save-note')) {
    e.preventDefault()
    if (isEditing.value) saveEdit()
  }
}

onMounted(() => window.addEventListener('keydown', handleGlobalKey))
onUnmounted(() => window.removeEventListener('keydown', handleGlobalKey))
</script>

<template>
  <div class="reader-panel">
    <template v-if="note">
      <!-- 子笔记面包屑导航 -->
      <nav v-if="isChildNote && parentNote && !isEditing" class="reader-breadcrumb">
        <button class="breadcrumb-item" @click="navigateToParent">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
          {{ parentNote.title || '未命名笔记' }}
        </button>
        <svg class="breadcrumb-sep" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="9 18 15 12 9 6" />
        </svg>
        <span class="breadcrumb-current">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
          {{ note.title || '未命名' }}
        </span>
      </nav>

      <!-- 简化版工具栏 -->
      <div class="reader-toolbar">
        <div class="rt-left">
          <!-- 子笔记入口（工具栏下拉，始终可见以便导航） -->
          <SubNotePanel
            v-if="!isEditing"
            :parent-id="subNotePanelParentId"
            :active-child-id="activeChildId"
            :is-child-note="false"
            dropdown
            @select="navigateToChild"
            @back="navigateToParent"
            @created="handleChildCreated"
          />

          <template v-if="isEditing">
            <button class="rt-btn rt-btn--cancel" @click="cancelEdit">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              <span>取消</span>
            </button>
            <!-- 编辑/分屏模式切换 -->
            <div class="rt-mode-switcher">
              <button class="rt-mode-btn" :class="{ active: editorMode === 'wysiwyg' }" @click="editorMode = 'wysiwyg'">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></svg>
                <span>编辑</span>
              </button>
              <button class="rt-mode-btn" :class="{ active: editorMode === 'split' }" @click="editorMode = 'split'">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" /><line x1="12" y1="3" x2="12" y2="21" /></svg>
                <span>分屏</span>
              </button>
            </div>
            <!-- 编辑模式下的主题切换 -->
            <ThemeSwitcher v-model="readingTheme" compact />
          </template>
        </div>

        <div class="rt-right">
          <button class="rt-btn rt-btn-fav" :class="{ 'is-active': note.isFavorite }" @click="toggleFavorite" data-tooltip-pos="bottom" :data-tooltip="note.isFavorite ? '取消收藏' : '收藏'">
            <svg width="14" height="14" viewBox="0 0 24 24" :fill="note.isFavorite ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
          </button>
          <button class="rt-btn rt-btn-pin" :class="{ 'is-active': note.isPinned }" @click="togglePin" data-tooltip-pos="bottom" :data-tooltip="note.isPinned ? '取消置顶' : '置顶'">
            <svg width="14" height="14" viewBox="0 0 24 24" :fill="note.isPinned ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>
          </button>

          <template v-if="isEditing">
            <button class="rt-btn rt-btn--save" :disabled="!editContent.trim() || saving" @click="saveEdit" :data-tooltip="saveShortcutKeys ? `保存${saveShortcutKeys}` : null" data-tooltip-pos="bottom">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></svg>
              <span>保存</span>
            </button>
          </template>
          <template v-else>
            <button class="rt-btn" :class="{ 'is-active': copySuccess }" @click="copyContent" data-tooltip-pos="bottom" :data-tooltip="copySuccess ? '已复制' : '复制正文'">
              <svg v-if="!copySuccess" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
              <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
            </button>
            <button class="rt-btn" @click="startEdit" data-tooltip="编辑" data-tooltip-pos="bottom">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
            </button>
          </template>

          <button class="rt-btn rt-btn--danger" @click="handleDelete" data-tooltip="删除" data-tooltip-pos="bottom">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
          </button>
        </div>

        <!-- 主题切换器（阅读模式时） -->
        <ThemeSwitcher v-if="!isEditing" v-model="readingTheme" compact />
      </div>

      <!-- WYSIWYG 编辑器工具条（不滚动） -->
      <template v-if="isEditing && editorMode === 'wysiwyg'">
        <div class="reader-editor-bar">
          <button type="button" class="reb-action" @click="insertImageFromFile">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>
            <span>图片</span>
          </button>
          <WikiLinkPicker
            :show="showLinkPicker"
            :search="linkSearch"
            :candidates="linkCandidates"
            @toggle="toggleLinkPicker"
            @update:search="linkSearch = $event"
            @select="insertWikiLink"
          />
          <button type="button" class="reb-action" :class="{ active: showFormatToolbar }" @click="showFormatToolbar = !showFormatToolbar">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7V4h16v3" /><path d="M9 20h6" /><path d="M12 4v16" /></svg>
            <span>格式</span>
          </button>
        </div>
        <EditorToolbar
          v-if="showFormatToolbar"
          @insert="handleToolbarInsert"
          @wrap="handleToolbarWrap"
        />
      </template>

      <!-- 内容区域 -->
      <div ref="readerContentRef" class="reader-content" :class="{ 'split-active': isEditing && editorMode === 'split' }">
        <!-- 编辑模式 -->
        <template v-if="isEditing">
          <form class="edit-form" :class="`theme-${readingTheme}`" @submit.prevent="saveEdit" novalidate>
            <input v-model="editTitle" type="text" class="edit-title" placeholder="笔记标题">

            <template v-if="editorMode === 'wysiwyg'">
              <MilkdownEditor ref="milkdownEditorRef" :key="editorKey" v-model="editContent" />
            </template>

            <SplitEditor
              v-else
              v-model:content="editContent"
              v-model:textarea-ref="detailTextareaRef"
              :show-link-picker="showLinkPicker"
              :link-search="linkSearch"
              :link-candidates="linkCandidates"
              @insert-image="insertImageFromFile"
              @toggle-link-picker="toggleLinkPicker"
              @update:link-search="linkSearch = $event"
              @select-link="insertWikiLink"
              @toolbar-insert="handleToolbarInsert"
              @toolbar-wrap="handleToolbarWrap"
              @paste="handlePaste"
            />

            <div class="edit-meta-row">
              <CategoryPicker v-model="editCategory" />
              <input v-model="editTags" type="text" class="edit-input" placeholder="标签（空格分隔）">
            </div>
          </form>
        </template>

        <!-- 阅读模式 -->
        <template v-else>
          <div class="reader-reading-layout">
            <article class="reader-article" :class="`theme-${readingTheme}`">
              <header class="note-hero">
                <h1 class="note-title">{{ note.title || '未命名笔记' }}</h1>
                <div class="note-meta">
                  <span class="meta-category">{{ note.category }}</span>
                  <span class="meta-date">创建于 {{ formatDate(note.createdAt) }}</span>
                  <span v-if="note.createdAt !== note.updatedAt" class="meta-date">
                    · 更新于 {{ formatDate(note.updatedAt) }}
                  </span>
                </div>
                <div v-if="note.tags.length > 0" class="note-tags">
                  <span v-for="tag in note.tags" :key="tag" class="tag">{{ tag }}</span>
                </div>
              </header>
              <div class="note-body">
                <template v-if="readingTheme === 'source'">
                  <pre class="source-raw"><code>{{ note.content }}</code></pre>
                </template>
                <MarkdownRenderer v-else :content="note.content" />
              </div>
              <BacklinksPanel :backlinks="backlinks" />
            </article>

            <!-- 右侧目录大纲 -->
            <NoteOutline
              :content="note.content"
              :scroll-container="readerContentRef"
            />
          </div>
        </template>
      </div>
    </template>

    <!-- 笔记不存在 -->
    <div v-else class="reader-404">
      <p>笔记不存在或已被删除</p>
    </div>

    <!-- 删除确认弹窗 -->
    <ConfirmDialog
      :open="showDeleteConfirm"
      title="确认删除笔记"
      :message="`将把 <strong>${note?.title || '未命名笔记'}</strong> 移入回收站。`"
      confirm-text="删除"
      confirm-type="danger"
      @confirm="confirmDelete"
      @cancel="showDeleteConfirm = false"
    />
  </div>
</template>

<style scoped>
.reader-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

/* ─── 面包屑导航 ─── */
.reader-breadcrumb {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-4);
  font-size: 0.75rem;
  color: var(--color-text-tertiary);
  background: var(--color-bg-tertiary);
  border-bottom: 1px solid var(--color-divider);
  flex-shrink: 0;
}

.breadcrumb-item {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--color-text-tertiary);
  padding: 2px var(--space-2);
  border-radius: var(--radius-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 200px;
  transition: color var(--duration-fast) var(--ease-out),
              background-color var(--duration-fast) var(--ease-out);
}

@media (hover: hover) {
  .breadcrumb-item:hover {
    color: var(--color-accent);
    background: var(--color-accent-muted);
  }
}

.breadcrumb-sep {
  flex-shrink: 0;
  color: var(--color-text-tertiary);
  opacity: 0.4;
}

.breadcrumb-current {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--color-accent);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 200px;
}

/* ─── 子笔记面板嵌入工具栏 ─── */
/* dropdown 面板相对于 .rt-left 定位，确保从工具栏底部弹出 */
.rt-left > :deep(.sub-note-panel.is-dropdown) {
  position: static;
}
.rt-left > :deep(.dropdown-panel) {
  top: calc(100% + var(--space-1));
}

/* ─── 工具栏 ─── */
.reader-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--color-divider);
  flex-shrink: 0;
  gap: var(--space-2);
  background: var(--color-glass);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  overflow: visible; /* 允许子笔记下拉面板溢出 */
  position: relative;
  z-index: 20; /* 确保下拉面板在内容区上方 */
}

.rt-left, .rt-right {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.rt-left {
  position: relative;
  overflow: visible;
  min-width: 32px; /* 防止展开时塌缩 */
  min-height: 32px; /* 匹配 panel-toggle 按钮高度，防止跳动 */
}

.rt-btn {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--color-text-tertiary);
  transition: background-color var(--duration-fast) var(--ease-out),
              color var(--duration-fast) var(--ease-out);
}

@media (hover: hover) {
  .rt-btn:hover {
    background: var(--color-bg-hover);
    color: var(--color-text-primary);
  }
  .rt-btn--danger:hover {
    background: var(--color-danger-muted);
    color: var(--color-danger);
  }
}

.rt-btn:active {
  transform: scale(0.95);
}

.rt-btn.is-active {
  color: var(--color-accent);
}

.rt-btn-fav.is-active {
  color: var(--color-warning);
}

.rt-btn-pin.is-active {
  color: var(--color-success);
}

.rt-btn--cancel {
  color: var(--color-text-tertiary);
}

@media (hover: hover) {
  .rt-btn--cancel:hover {
    color: var(--color-danger);
    background: var(--color-danger-muted);
  }
}

.rt-btn--save {
  background: var(--color-accent);
  color: #fff;
  padding: var(--space-1) var(--space-3);
}

.rt-btn--save:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@media (hover: hover) {
  .rt-btn--save:hover:not(:disabled) {
    background: color-mix(in oklch, var(--color-accent), white 12%);
    transform: translateY(-1px);
  }
}

/* ─── 编辑/分屏切换 ─── */
.rt-mode-switcher {
  display: flex;
  gap: 2px;
  background: var(--color-bg-tertiary);
  border-radius: var(--radius-sm);
  padding: 2px;
}

.rt-mode-btn {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px var(--space-2);
  border-radius: calc(var(--radius-sm) - 1px);
  font-size: 0.7rem;
  font-weight: 500;
  color: var(--color-text-tertiary);
  transition: background-color var(--duration-fast) var(--ease-out),
              color var(--duration-fast) var(--ease-out);
}

.rt-mode-btn.active {
  background: var(--color-surface);
  color: var(--color-text-primary);
  box-shadow: 0 1px 2px var(--color-shadow);
}

/* ─── 编辑器工具条 ─── */
.reader-editor-bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-4);
  background: var(--color-bg-tertiary);
  border-bottom: 1px solid var(--color-border);
  flex-shrink: 0;
}

.reb-action {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.7rem;
  font-weight: 500;
  color: var(--color-text-tertiary);
  padding: 2px var(--space-2);
  border-radius: var(--radius-sm);
  transition: background-color var(--duration-fast) var(--ease-out),
              color var(--duration-fast) var(--ease-out);
}

@media (hover: hover) {
  .reb-action:hover {
    background: var(--color-bg-hover);
    color: var(--color-accent);
  }
}

/* ─── 内容区域 ─── */
.reader-content {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--space-4) var(--space-6);
  min-height: 0;
}

.reader-content.split-active {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.reader-content.split-active > .edit-form {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  max-width: none;
}

.reader-content > form {
  max-width: 800px;
  margin: 0 auto;
}

/* 阅读模式双栏布局 */
.reader-reading-layout {
  position: relative;
  display: flex;
  gap: var(--space-4);
  margin: 0 auto;
  align-items: flex-start;
}

.reader-reading-layout > .reader-article {
  flex: 1;
  min-width: 0;
}

/* ─── 编辑表单 ─── */
.edit-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.edit-title {
  font-size: 1.3rem;
  font-weight: 700;
  padding: var(--space-3) var(--space-4);
  margin-bottom: var(--space-2);
  background: var(--color-bg-secondary);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-text-primary);
  width: 100%;
  transition: border-color var(--duration-fast) var(--ease-out),
              box-shadow var(--duration-fast) var(--ease-out);
}

.edit-title:focus {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 3px oklch(from var(--color-accent) l c h / 0.12);
}

.edit-title::placeholder {
  color: var(--color-text-tertiary);
  font-weight: 400;
}

.edit-meta-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-4);
  padding: var(--space-4);
  margin-top: var(--space-2);
  background: var(--color-bg-secondary);
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  flex-shrink: 0;
}

.edit-input {
  padding: var(--space-2) var(--space-3);
  background: var(--color-bg-primary);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-primary);
  font-size: 0.85rem;
  transition: border-color var(--duration-fast) var(--ease-out);
}

.edit-input:focus {
  border-color: var(--color-accent);
}

.edit-input::placeholder {
  color: var(--color-text-tertiary);
}

/* ─── 阅读文章 ─── */
.reader-article {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.note-hero {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--color-divider);
}

.note-title {
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--color-text-primary);
  line-height: 1.3;
}

.note-meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.meta-category {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--color-accent-text);
  padding: 2px var(--space-2);
  background: var(--color-accent-muted);
  border-radius: var(--radius-full);
}

.meta-date {
  font-size: 0.75rem;
  color: var(--color-text-tertiary);
}

.note-tags {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.tag {
  font-size: 0.7rem;
  font-weight: 500;
  color: var(--color-text-secondary);
  padding: 2px var(--space-2);
  background: var(--color-bg-tertiary);
  border-radius: var(--radius-full);
}

.note-body {
  position: relative;
}

.copy-content-btn {
  position: absolute;
  top: 0;
  right: 0;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-sm);
  color: var(--color-text-tertiary);
  transition: background-color var(--duration-fast) var(--ease-out),
              color var(--duration-fast) var(--ease-out);
  z-index: 2;
}

@media (hover: hover) {
  .copy-content-btn:hover {
    background: var(--color-bg-hover);
    color: var(--color-text-primary);
  }
}

.copy-content-btn.copied {
  color: var(--color-success);
}

/* ─── 404 ─── */
.reader-404 {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--color-text-tertiary);
  font-size: 0.9rem;
}
</style>
