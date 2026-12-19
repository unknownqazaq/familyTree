<template>
  <Teleport to="body">
    <Transition name="drawer">
      <div v-if="ui.drawerOpen" class="drawer-root" @keydown.esc.stop="close">
        <div class="scrim" @click="close"></div>
        <aside
          ref="panel"
          class="drawer"
          role="dialog"
          aria-modal="true"
          :aria-label="t('nav.menu')"
          tabindex="-1"
          @keydown.tab="trapFocus"
        >
          <div class="drawer-head">
            <span class="drawer-title">{{ t('nav.brand') }}</span>
          </div>

          <nav class="drawer-nav">
            <router-link v-for="item in items" :key="item.key" :to="item.to" class="drawer-link">
              {{ t(item.labelKey) }}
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
import { useTheme } from '../../composables/useTheme'
import { buildMenuItems } from '../../utils/menu'

const authStore = useAuthStore()
const ui = useUiStore()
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

function close() { ui.drawerOpen = false }

function logout() {
  authStore.logout()
  close()
  router.push('/')
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, [tabindex]:not([tabindex="-1"])'
function trapFocus(e) {
  const els = [...panel.value.querySelectorAll(FOCUSABLE)]
  if (!els.length) return
  const first = els[0]
  const last = els[els.length - 1]
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
}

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
  padding: 12px 14px; border-radius: var(--radius-field);
  color: var(--text); font-size: 16px; font-weight: 500;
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
