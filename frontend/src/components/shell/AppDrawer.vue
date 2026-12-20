<template>
  <Teleport to="body">
    <Transition name="drawer">
      <div v-if="ui.drawerOpen" class="drawer-root">
        <div class="scrim" @click="close"></div>
        <aside
          ref="panel"
          class="drawer"
          role="dialog"
          aria-modal="true"
          :aria-label="t('nav.menu')"
          tabindex="-1"
        >
          <div class="drawer-head">
            <span class="drawer-title">{{ t('nav.brand') }}</span>
          </div>

          <nav class="drawer-nav">
            <router-link v-for="item in items" :key="item.key" :to="item.to" class="drawer-link">
              {{ t(item.labelKey) }}
              <span v-if="counts[item.key]" class="drawer-count">{{ counts[item.key] }}</span>
            </router-link>
          </nav>

          <div class="drawer-foot">
            <label class="theme-row">
              <span>{{ t('nav.theme') }}</span>
              <input type="checkbox" role="switch" :checked="dark" @change="toggleTheme" />
            </label>
            <template v-if="authStore.isAuthenticated">
              <button class="btn btn-ghost foot-btn" type="button" @click="logout">{{ t('nav.logout') }}</button>
            </template>
            <template v-else>
              <router-link to="/login" class="btn btn-primary foot-btn">{{ t('nav.login') }}</router-link>
              <router-link to="/register" class="btn btn-ghost foot-btn">{{ t('nav.register') }}</router-link>
            </template>
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../../stores/auth'
import { useUiStore } from '../../stores/ui'
import { useModerationStore } from '../../stores/moderation'
import { useRequestsStore } from '../../stores/requests'
import { useTheme } from '../../composables/useTheme'
import { useModalKeys } from '../../composables/useModalKeys'
import { buildMenuItems } from '../../utils/menu'

const authStore = useAuthStore()
const ui = useUiStore()
const moderation = useModerationStore()
const requests = useRequestsStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { dark, toggle: toggleTheme } = useTheme()

const panel = ref(null)
const items = computed(() => buildMenuItems({
  isAuthenticated: authStore.isAuthenticated,
  isStaff: authStore.isStaff,
  isAdmin: authStore.isAdmin,
}))
/** What waits for the user, by menu item. */
const counts = computed(() => ({ moderation: moderation.total, requests: requests.unseen }))

function close() { ui.drawerOpen = false }

function logout() {
  authStore.logout()
  close()
  router.push('/')
}

// Esc and the focus trap, wherever focus is while the drawer is open.
useModalKeys(panel, () => ui.drawerOpen, close)

let opener = null
watch(() => ui.drawerOpen, async (open) => {
  if (open) {
    opener = document.activeElement
    await nextTick()
    panel.value?.focus()
  } else {
    const el = opener
    opener = null
    if (el && el.isConnected) el.focus()
  }
})

watch(() => route.fullPath, close)

// Also when the role becomes known while the menu is already open.
watch(() => ui.drawerOpen && authStore.isStaff, (show) => { if (show) moderation.loadCounts() })
watch(() => ui.drawerOpen && authStore.isAuthenticated, (show) => { if (show) requests.loadUnseen() })
</script>

<style scoped>
.drawer-root { position: fixed; inset: 0; z-index: 200; }
.scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.45); }
.drawer {
  position: absolute; top: 0; left: 0; bottom: 0;
  width: 300px; max-width: 86vw;
  display: flex; flex-direction: column;
  background: var(--bg); color: var(--text);
  border-right: 1px solid var(--line);
  box-shadow: var(--shadow-2);
  outline: none;
}
.drawer-head {
  height: var(--header-h); padding: 0 20px;
  display: flex; align-items: center;
  border-bottom: 1px solid var(--line);
}
.drawer-title { font-size: 18px; font-weight: 700; }
.drawer-nav { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 2px; }
.drawer-link {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 12px 14px; border-radius: var(--radius-field);
  color: var(--text); font-size: 16px; font-weight: 500;
}
.drawer-count {
  min-width: 24px; padding: 1px 8px;
  border-radius: 999px; background: var(--node-branch-bg); color: var(--node-branch-text);
  font-size: 13px; font-weight: 600; text-align: center;
}
.drawer-link:hover { background: var(--bg-2); color: var(--text); }
.drawer-link.router-link-active { background: var(--bg-2); color: var(--accent); }
.drawer-foot {
  padding: 12px; border-top: 1px solid var(--line);
  display: flex; flex-direction: column; gap: 8px;
}
.theme-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 14px; font-size: 15px; color: var(--text); cursor: pointer;
}
.theme-row input { width: 18px; height: 18px; accent-color: var(--accent); cursor: pointer; }
.foot-btn { width: 100%; }

.drawer-enter-active, .drawer-leave-active { transition: opacity 0.2s ease; }
.drawer-enter-active .drawer, .drawer-leave-active .drawer { transition: transform 0.2s ease; }
.drawer-enter-from, .drawer-leave-to { opacity: 0; }
.drawer-enter-from .drawer, .drawer-leave-to .drawer { transform: translateX(-100%); }
@media (prefers-reduced-motion: reduce) {
  .drawer-enter-active, .drawer-leave-active,
  .drawer-enter-active .drawer, .drawer-leave-active .drawer { transition: none; }
}
</style>
