<template>
  <div class="app-layout">
    <AppHeader />
    <AppDrawer />
    <SearchOverlay />
    <main class="main-content" :class="{ 'main-content--fullscreen': route.meta.fullscreen, 'main-content--paper': route.meta.paper }">
      <RouterView v-slot="{ Component }">
        <Transition name="page" mode="out-in">
          <component :is="Component" />
        </Transition>
      </RouterView>
    </main>
    <AppFooter v-if="!route.meta.fullscreen" />
    <!-- On the tree (the only full-screen page) a phone has the sheet at the bottom: the toast goes above it, as the tree's own. -->
    <div
      class="app-toast"
      :class="{ 'app-toast--over-sheet': route.meta.fullscreen }"
      :style="{ '--sheet-h': `${SHEET_H}px` }"
      role="status"
      aria-live="polite"
    >
      <p v-if="ui.toast">
        <RequestsHint v-if="ui.toast.keypath" :keypath="ui.toast.keypath" />
        <template v-else>{{ ui.toast }}</template>
      </p>
    </div>
  </div>
</template>

<script setup>
import { useRoute } from 'vue-router'
import { useTheme } from './composables/useTheme'
import { useUiStore } from './stores/ui'
import { SHEET_H } from './utils/treeNav'
import AppHeader from './components/shell/AppHeader.vue'
import AppDrawer from './components/shell/AppDrawer.vue'
import SearchOverlay from './components/shell/SearchOverlay.vue'
import RequestsHint from './components/requests/RequestsHint.vue'
import AppFooter from './components/AppFooter.vue'

const route = useRoute()
const ui = useUiStore()
useTheme()
</script>

<style scoped>
.app-toast {
  position: fixed;
  left: 50%;
  bottom: 24px;
  z-index: 150;
  width: max-content;
  max-width: calc(100% - 32px);
  transform: translateX(-50%);
  pointer-events: none;
}
.app-toast p {
  padding: 10px 16px;
  background: var(--text);
  color: var(--bg);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-2);
  font-size: 14px;
  font-weight: 500;
  text-align: center;
}
@media (max-width: 640px) {
  .app-toast--over-sheet { bottom: calc(var(--sheet-h) + 16px); }
}
</style>
