<script setup lang="ts">
import { useRoute } from 'vue-router'
import CloudSyncPanel from '../components/CloudSyncPanel.vue'

const route = useRoute()
</script>

<template>
  <section class="sync-page" :class="{ mobile: route.meta.mobile }">
    <div class="sync-page-inner">
      <RouterLink :to="route.meta.mobile ? '/m/settings' : '/settings'" class="back-link">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m7 7-7-7 7-7" /></svg>
        设置
      </RouterLink>
      <h1 v-if="!route.meta.mobile">云同步</h1>
      <CloudSyncPanel />
    </div>
  </section>
</template>

<style scoped>
.sync-page { height: 100%; overflow: auto; padding-block: 8px 28px; }
.sync-page-inner {
  max-width: 660px;
  padding: 24px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-bg-secondary);
}
h1 { margin: 0 0 20px; font-size: 1.55rem; }
.back-link { display: inline-flex; min-height: 36px; align-items: center; gap: 8px; margin-bottom: 12px; color: var(--color-text-secondary); }
.mobile { padding: 12px 18px 24px; }
.mobile .sync-page-inner { border: 0; background: transparent; padding: 0; margin-inline: auto; }
.mobile .back-link { min-height: 44px; }
</style>
