<script setup lang="ts">
import { useAppMode } from './composables/useAppMode'
import DesktopLayout from './layouts/DesktopLayout.vue'
import MobileLayout from './mobile/MobileLayout.vue'
import { useNotesStore } from './stores/notes'

const { isMobileMode, isPopoutMode } = useAppMode()
const notes = useNotesStore()
</script>

<template>
  <RouterView v-if="isPopoutMode" />
  <MobileLayout v-else-if="isMobileMode" />
  <DesktopLayout v-else />
  <aside v-if="notes.storageError" class="vault-error" role="alert">
    {{ notes.storageError }}
    <button type="button" @click="notes.storageError = ''" aria-label="关闭提示">×</button>
  </aside>
</template>

<style scoped>
.vault-error {
  position: fixed;
  inset: max(12px, env(safe-area-inset-top)) 12px auto;
  margin-inline: auto;
  max-width: 540px;
  z-index: 1500;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-md);
  background: var(--color-bg-secondary);
  color: var(--color-text-primary);
  font-size: 0.875rem;
}
.vault-error button { font-size: 1.25rem; min-width: 32px; min-height: 32px; }
</style>
