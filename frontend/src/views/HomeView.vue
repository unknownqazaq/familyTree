<template>
  <div class="home">
    <section class="hero">
      <h1>{{ t('home.title') }}</h1>
      <p class="hero__lead">{{ t('home.lead') }}</p>
      <button type="button" class="hero__search" aria-haspopup="dialog" @click="ui.openSearch()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <span>{{ t('home.searchHint') }}</span>
      </button>
      <p class="hero__stats">{{ statsText }}</p>
    </section>

    <section v-if="!failed && (!stats || branches.length)" class="branches" :aria-label="t('home.branches')" :aria-busy="stats ? undefined : 'true'">
      <template v-if="stats">
        <router-link v-for="b in branches" :key="b.id" :to="`/tree/${b.id}`" class="branch">
          <span class="branch__name">{{ displayName(b) }}</span>
          <span class="branch__count">{{ b.descendants ? t('home.descendants', { n: number(b.descendants) }, b.descendants) : t('search.branchEmpty') }}</span>
        </router-link>
      </template>
      <template v-else><span v-for="i in 3" :key="i" class="branch branch--wait"></span></template>
    </section>

    <nav class="links" :aria-label="t('home.links')">
      <router-link to="/tree" class="btn btn-primary">{{ t('home.viewTree') }}</router-link>
      <router-link to="/relation" class="btn btn-ghost">{{ t('nav.path') }}</router-link>
      <router-link :to="auth.isAuthenticated ? '/person/new' : '/register'" class="btn btn-ghost">{{ t('home.addKin') }}</router-link>
    </nav>
  </div>
</template>

<script setup>
/**
 * The front page: find yourself, the zhuz as entrances to the tree, and how
 * much is in it. When the numbers fail to load the rest still works.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import api from '../api'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'
import { displayName } from '../utils/lineage'

const auth = useAuthStore()
const ui = useUiStore()
const { t, locale } = useI18n()

const stats = ref(null)
const failed = ref(false)
const branches = computed(() => stats.value?.branches || [])
const number = (n) => new Intl.NumberFormat(locale.value).format(n)

const statsText = computed(() => {
  const s = stats.value
  if (!s?.people) return ''
  return [
    t('home.people', { n: number(s.people) }, s.people),
    s.generations && t('home.generations', { n: s.generations }, s.generations),
  ].filter(Boolean).join(' · ')
})

onMounted(async () => {
  try {
    const { data } = await api.get('/stats')
    stats.value = data && typeof data === 'object' ? data : { branches: [] }
  } catch {
    failed.value = true
  }
})
</script>

<style scoped>
.home { max-width: 860px; margin: 0 auto; padding: 40px 0 24px; display: flex; flex-direction: column; gap: 32px; }

.hero { text-align: center; }
.hero h1 { margin: 0; font-size: clamp(40px, 7vw, 60px); line-height: 1.1; letter-spacing: -0.03em; color: var(--accent); }
.hero__lead { margin: 10px 0 24px; font-size: 18px; color: var(--text-2); }
.hero__search {
  width: 100%; max-width: 560px; height: 58px; margin: 0 auto; padding: 0 20px;
  display: flex; align-items: center; gap: 12px;
  border: 1px solid var(--field-border); border-radius: 16px;
  background: var(--bg); color: var(--text-3);
  box-shadow: var(--shadow-card);
  font: inherit; font-size: 17px; text-align: left; cursor: text;
  transition: border-color 0.15s;
}
.hero__search:hover { border-color: var(--accent); }
.hero__search svg { flex-shrink: 0; color: var(--accent); }
.hero__search span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* the line keeps its height while the numbers load */
.hero__stats { min-height: 24px; margin: 18px 0 0; font-size: 15px; line-height: 24px; color: var(--text-2); }

.branches { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.branch {
  min-height: 92px; padding: 20px 22px; box-sizing: border-box;
  display: flex; flex-direction: column; justify-content: center; gap: 4px;
  border: 1px solid transparent; border-radius: var(--radius-card);
  background: var(--node-branch-bg); color: var(--node-branch-text);
  transition: border-color 0.15s;
}
.branch:hover { border-color: var(--accent); color: var(--node-branch-text); }
.branch--wait { background: var(--bg-2); }
.branch__name { font-size: 20px; font-weight: 700; }
.branch__count { font-size: 14px; }

.links { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }

@media (max-width: 640px) {
  .home { padding: 20px 0 12px; gap: 24px; }
  .branches { grid-template-columns: 1fr; gap: 10px; }
  .branch { min-height: 64px; padding: 14px 18px; flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; }
  .branch__name { font-size: 18px; }
  .branch__count { font-size: 13px; text-align: right; }
  .links .btn { flex: 1 1 100%; }
}
@media (prefers-reduced-motion: reduce) { .hero__search, .branch { transition: none; } }
</style>
