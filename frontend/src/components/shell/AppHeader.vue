<template>
  <header class="app-header">
    <div class="header-row">
      <div class="header-left">
        <button
          ref="menuBtn"
          class="icon-btn"
          type="button"
          :aria-label="t('nav.menu')"
          aria-haspopup="dialog"
          :aria-expanded="ui.drawerOpen"
          data-shell-trigger="menu"
          @click="ui.toggleDrawer()"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
        <router-link to="/" class="brand">{{ t('nav.brand') }}</router-link>
      </div>

      <nav v-if="crumbs.length" class="crumbs crumbs-inline" aria-label="Breadcrumb">
        <BreadcrumbItems :crumbs="crumbs" />
      </nav>

      <div class="header-right">
        <select v-model="localeValue" class="lang-select" :aria-label="t('nav.language')">
          <option value="ru">RU</option>
          <option value="en">EN</option>
          <option value="kk">KK</option>
        </select>
        <button
          class="icon-btn"
          type="button"
          :aria-label="t('nav.search')"
          aria-haspopup="dialog"
          data-shell-trigger="search"
          @click="ui.openSearch()"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </button>
        <router-link v-if="authStore.isAuthenticated" to="/settings" class="avatar" :aria-label="t('nav.settings')">{{ avatarLetter }}</router-link>
        <router-link v-else to="/login" class="btn btn-primary login-btn">{{ t('nav.login') }}</router-link>
      </div>
    </div>

    <nav v-if="crumbs.length" class="crumbs crumbs-strip" aria-label="Breadcrumb">
      <BreadcrumbItems :crumbs="crumbs" />
    </nav>
  </header>
</template>

<script setup>
import { computed, defineComponent, h } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { setLocale } from '../../i18n'
import { useAuthStore } from '../../stores/auth'
import { useUiStore } from '../../stores/ui'

const authStore = useAuthStore()
const ui = useUiStore()
const { t, locale } = useI18n()

const localeValue = computed({
  get: () => locale.value,
  set: (v) => setLocale(v),
})

const avatarLetter = computed(() => {
  const u = authStore.user
  if (u?.first_name) return u.first_name.charAt(0).toUpperCase()
  if (u?.email) return u.email.charAt(0).toUpperCase()
  return '?'
})

// More than 5 items: first › … › last three
const crumbs = computed(() => {
  const items = ui.breadcrumb
  if (items.length <= 5) return items
  return [items[0], { id: 'collapsed', name: '…' }, ...items.slice(-3)]
})

const BreadcrumbItems = defineComponent({
  props: { crumbs: { type: Array, required: true } },
  setup(props) {
    return () => props.crumbs.flatMap((c, i) => {
      const last = i === props.crumbs.length - 1
      const nodes = []
      if (i > 0) nodes.push(h('span', { class: 'sep', 'aria-hidden': 'true' }, '›'))
      if (c.id === 'collapsed') nodes.push(h('span', { class: 'crumb crumb-collapsed' }, c.name))
      else if (last) nodes.push(h('span', { class: 'crumb crumb-current', 'aria-current': 'page' }, c.name))
      else nodes.push(h(RouterLink, { to: `/tree/${c.id}`, class: 'crumb' }, () => c.name))
      return nodes
    })
  },
})
</script>

<style scoped>
.app-header {
  position: sticky;
  top: 0;
  z-index: 100;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
}
.header-row {
  height: var(--header-h);
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 16px;
}
.header-left, .header-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.header-right { margin-left: auto; }
.brand { font-size: 18px; font-weight: 700; color: var(--text); letter-spacing: -0.01em; }
.brand:hover { color: var(--accent); }

.icon-btn {
  width: 40px; height: 40px;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: none; border-radius: var(--radius-field);
  color: var(--text-2); cursor: pointer;
}
.icon-btn:hover { background: var(--bg-2); color: var(--text); }

.lang-select {
  height: 36px; padding: 0 8px;
  background: var(--bg-2); color: var(--text-2);
  border: 1px solid var(--line); border-radius: var(--radius-field);
  font: 600 12px var(--font); cursor: pointer;
}
.avatar {
  width: 36px; height: 36px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent); color: var(--accent-contrast);
  font-weight: 600; font-size: 14px;
}
.avatar:hover { background: var(--accent-hover); color: var(--accent-contrast); }
.login-btn { min-height: 36px; padding: 0 14px; }

.crumbs {
  display: flex; align-items: center; gap: 6px;
  min-width: 0; font-size: 14px; color: var(--text-2);
}
.crumbs-inline { flex: 1; overflow: hidden; white-space: nowrap; }
.crumbs-strip { display: none; }
.crumbs :deep(.crumb) { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; }
.crumbs :deep(a.crumb:hover) { color: var(--accent); }
.crumbs :deep(.crumb-current) { color: var(--text); font-weight: 600; }
.crumbs :deep(.sep) { color: var(--text-2); }

@media (max-width: 640px) {
  .header-row { padding: 0 8px; gap: 8px; }
  .crumbs-inline { display: none; }
  .crumbs-strip {
    display: flex; height: 36px; padding: 0 16px;
    border-top: 1px solid var(--line); background: var(--bg-2);
    overflow-x: auto; white-space: nowrap;
  }
}
</style>
