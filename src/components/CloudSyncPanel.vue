<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { useNotesStore } from '../stores/notes'
import { useSyncStore } from '../stores/sync'

const notes = useNotesStore()
const sync = useSyncStore()
const form = reactive({ url: '', key: '', email: '', password: '' })

watch([() => sync.profile, () => notes.binding], ([profile, binding]) => {
  form.url = binding?.url ?? profile?.url ?? form.url
  form.key = profile?.key ?? form.key
  form.email = profile?.email ?? form.email
}, { immediate: true })

const status = computed(() => {
  if (sync.syncing) return '正在同步…'
  if (sync.error) return '同步需要处理'
  if (!sync.online) return '离线 · 笔记已保存在本机'
  if (notes.pendingSyncCount) return `${notes.pendingSyncCount} 项改动待同步`
  if (sync.lastSync) return `上次同步 ${new Date(sync.lastSync).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}`
  return '已连接'
})

function signIn() {
  const input = { ...form }
  form.password = ''
  void sync.signIn(input)
}
</script>

<template>
  <div class="sync-panel">
    <template v-if="sync.connected">
      <div class="account">
        <strong>{{ sync.email }}</strong>
        <p role="status">{{ status }}</p>
      </div>
      <div class="actions">
        <button type="button" class="primary" :disabled="sync.syncing || sync.working || !sync.online" @click="sync.syncNow">立即同步</button>
        <button type="button" :disabled="sync.working" @click="sync.signOut">退出登录</button>
      </div>
      <p v-if="sync.conflicts" role="status" class="sync-message">
        检测到 {{ sync.conflicts }} 项冲突。产生的副本可在笔记里搜索「冲突副本」。
      </p>
    </template>

    <form v-else class="sync-form" @submit.prevent="signIn">
      <p>在两台设备上登录同一个 Supabase 项目和账号。首次登录会把本机笔记加入同步。</p>
      <label>
        项目地址
        <input v-model="form.url" type="url" inputmode="url" autocomplete="off" placeholder="https://你的项目.supabase.co" required :readonly="!!notes.binding">
      </label>
      <label>
        Publishable key
        <input v-model="form.key" type="text" spellcheck="false" autocapitalize="none" autocomplete="off" required>
      </label>
      <label>
        邮箱
        <input v-model="form.email" type="email" autocomplete="username" required>
      </label>
      <label>
        密码
        <input v-model="form.password" type="password" autocomplete="current-password" required>
      </label>
      <div class="actions">
        <button class="primary" :disabled="sync.working || !sync.online" type="submit">{{ sync.working ? '正在连接…' : '登录并同步' }}</button>
      </div>
      <p v-if="!sync.online" class="sync-message">联网后可以登录。</p>
    </form>

    <p v-if="sync.error" class="sync-error" role="alert">{{ sync.error }}</p>
  </div>
</template>

<style scoped>
.sync-panel { display: grid; gap: 16px; }
.sync-form { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.sync-form p, .sync-form .actions { grid-column: 1 / -1; }
.sync-form label { display: grid; gap: 6px; color: var(--color-text-secondary); font-size: .875rem; }
.sync-form input {
  width: 100%;
  min-height: 44px;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg-primary);
  color: var(--color-text-primary);
  font-size: 1rem;
}
.sync-form input:focus-visible { border-color: var(--color-accent); }
p { margin: 0; color: var(--color-text-secondary); font-size: .9rem; line-height: 1.6; }
.account strong { display: block; overflow-wrap: anywhere; margin-block-end: 4px; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; }
.actions button {
  min-height: 44px;
  padding-inline: 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  font-weight: 650;
}
.actions .primary { background: var(--color-accent); color: var(--color-text-inverse); border-color: transparent; }
.actions button:disabled { opacity: .55; }
.sync-error { color: var(--color-danger); overflow-wrap: anywhere; }
@media (max-width: 680px), (pointer: coarse) {
  .sync-form { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .actions button { flex: 1; }
}
</style>
