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
          @click="ui.toggleDrawer()"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
        <router-link to="/" class="brand">{{ t('nav.brand') }}</router-link>
      </div>

      <nav v-if="crumbs.length" class="crumbs crumbs-inline" :aria-label="t('nav.breadcrumb')">
        <BreadcrumbItems :crumbs="crumbs" />
      </nav>

      <div class="header-right">
        <div class="lang" role="group" :aria-label="t('nav.language')">
          <template v-for="(l, i) in LOCALES" :key="l.code">
            <span v-if="i > 0" class="lang-dot" aria-hidden="true">·</span>
            <button
              type="button"
              class="lang-btn"
              :class="{ 'lang-btn--active': locale === l.code }"
              :aria-current="locale === l.code ? 'true' : undefined"
              @click="setLocale(l.code)"
            >{{ t(l.key) }}</button>
          </template>
        </div>
        <button
          type="button"
          class="lang-cycle"
          :aria-label="t('nav.language')"
          @click="setLocale(nextLocale)"
        >{{ t(currentLocale.key) }}</button>
        <button
          class="icon-btn"
          type="button"
          :aria-label="t('nav.search')"
          aria-haspopup="dialog"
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

    <div v-if="crumbs.length" class="crumbs-strip">
      <nav class="crumbs" :aria-label="t('nav.breadcrumb')">
        <BreadcrumbItems :crumbs="phoneCrumbs" show-count />
      </nav>
      <span v-if="ui.generation > 0" class="strip-gen">{{ t('tree.generation', { n: ui.generation }) }}</span>
    </div>
  </header>
</template>

<script setup>
import { computed, defineComponent, h } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { setLocale } from '../../i18n'
import { compactCrumbs } from '../../utils/crumbs'
import { useAuthStore } from '../../stores/auth'
import { useUiStore } from '../../stores/ui'

const authStore = useAuthStore()
const ui = useUiStore()
const { t, locale } = useI18n()

const LOCALES = [
  { code: 'kk', key: 'nav.langKk' },
  { code: 'ru', key: 'nav.langRu' },
  { code: 'en', key: 'nav.langEn' },
]
const currentLocale = computed(() => LOCALES.find((l) => l.code === locale.value) ?? LOCALES[1])
const nextLocale = computed(() => LOCALES[(LOCALES.indexOf(currentLocale.value) + 1) % LOCALES.length].code)

const avatarLetter = computed(() => {
  const u = authStore.user
  if (u?.first_name) return u.first_name.charAt(0).toUpperCase()
  if (u?.email) return u.email.charAt(0).toUpperCase()
  return '?'
})

const crumbs = computed(() =>
  compactCrumbs(ui.breadcrumb.map((c) => ({ id: c.id, label: c.name }))),
)

// Phone strip (board TumPhone): first, «…N…», last two.
const phoneCrumbs = computed(() =>
  compactCrumbs(ui.breadcrumb.map((c) => ({ id: c.id, label: c.name })), 1, 2),
)

const BreadcrumbItems = defineComponent({
  props: {
    crumbs: { type: Array, required: true },
    /** Show «…N…» for a gap (phone) instead of a bare «…». */
    showCount: { type: Boolean, default: false },
  },
  setup(props) {
    return () => props.crumbs.flatMap((c, i) => {
      const last = i === props.crumbs.length - 1
      const nodes = []
      if (i > 0) nodes.push(h('span', { class: 'sep', 'aria-hidden': 'true' }, '›'))
      if (c.gap) nodes.push(h('span', { class: 'crumb crumb-collapsed' }, props.showCount ? `…${c.hidden}…` : '…'))
      else if (last) nodes.push(h('span', { class: 'crumb crumb-current', 'aria-current': 'page' }, c.label))
      else nodes.push(h(RouterLink, { to: `/tree/${c.id}`, class: 'crumb' }, () => c.label))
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
.brand { font-size: 20px; font-weight: 700; color: var(--accent); letter-spacing: -0.01em; }
.brand:hover { color: var(--accent-hover); }

.icon-btn {
  width: 40px; height: 40px;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: none; border-radius: var(--radius-field);
  color: var(--text-2); cursor: pointer;
}
.icon-btn:hover { background: var(--bg-2); color: var(--text); }

.lang { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text-2); }
.lang-btn, .lang-cycle {
  padding: 6px 2px; background: transparent; border: none; cursor: pointer;
  font: 500 13px var(--font); letter-spacing: 0.04em; color: var(--text-2);
}
.lang-btn:hover, .lang-cycle:hover { color: var(--accent); }
.lang-btn--active { font-weight: 700; color: var(--text); }
.lang-cycle { display: none; font-weight: 700; color: var(--text); }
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
  min-width: 0; font-size: 13px; color: var(--text-2);
}
.crumbs-inline { flex: 1; overflow: hidden; white-space: nowrap; }
.crumbs-strip { display: none; }
.strip-gen { flex-shrink: 0; font-size: 12px; color: var(--text-2); }
.crumbs :deep(.crumb) { color: var(--text-2); flex-shrink: 0; }
.crumbs :deep(a.crumb:hover) { color: var(--accent); }
.crumbs :deep(.crumb-current) { color: var(--accent); font-weight: 600; flex-shrink: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crumbs :deep(.sep) { color: var(--text-2); }

@media (max-width: 640px) {
  .header-row { padding: 0 8px; gap: 8px; }
  .crumbs-inline { display: none; }
  .crumbs-strip {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    height: 36px; padding: 0 16px;
    border-top: 1px solid var(--line); background: var(--bg-2);
    white-space: nowrap;
  }
  .crumbs-strip .crumbs { flex: 1; overflow-x: auto; }
}

@media (max-width: 599px) {
  .lang { display: none; }
  .lang-cycle { display: inline-block; }
}
</style>
