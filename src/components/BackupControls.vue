<script setup lang="ts">
import { useBackupActions } from '../composables/useBackupActions'

const { busy, backupMessage, exportBackup, exportMarkdown, importBackup } = useBackupActions()
</script>

<template>
  <div class="backup-controls">
    <div class="backup-actions">
      <button type="button" :disabled="busy" @click="importBackup">导入笔记</button>
      <button type="button" :disabled="busy" @click="exportBackup">导出 JSON</button>
      <button type="button" :disabled="busy" @click="exportMarkdown">导出 Markdown</button>
    </div>
    <p v-if="backupMessage" role="status">{{ backupMessage }}</p>
  </div>
</template>

<style scoped>
.backup-controls { display: grid; gap: 10px; }
.backup-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.backup-actions button {
  padding: 8px 12px;
  min-height: 44px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  background: var(--color-bg-primary);
  font-size: .875rem;
}
.backup-actions button:disabled { opacity: .5; }
p { margin: 0; color: var(--color-text-secondary); font-size: .85rem; }
</style>
