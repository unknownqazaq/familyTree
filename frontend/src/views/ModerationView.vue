<template>
  <div class="moderation-page">
    <h1 ref="title" tabindex="-1">{{ t('moderation.title') }}</h1>

    <nav class="tabs" :aria-label="t('moderation.title')">
      <router-link
        v-for="x in tabs"
        :key="x.key"
        :to="{ path: '/moderation', query: x.key === 'pending' ? {} : { tab: x.key } }"
        replace
        :class="['tab', { 'is-active': tab === x.key }]"
        :aria-current="tab === x.key ? 'page' : undefined"
      >{{ x.label }}<span v-if="x.count" class="tab__count">{{ x.count }}</span></router-link>
    </nav>

    <p class="notice" role="status" aria-live="polite">{{ notice }}</p>

    <div v-if="failed" class="card state">
      <p role="alert">{{ t('moderation.loadFailed') }}</p>
      <button type="button" class="btn btn-primary" @click="load">{{ t('tree.retry') }}</button>
    </div>
    <p v-else-if="loading && !items.length" class="state">{{ t('moderation.loading') }}</p>
    <template v-else-if="items.length">
      <p v-if="count > items.length" class="part">{{ t('moderation.firstN', { n: items.length, total: count }) }}</p>
      <ul ref="list" class="cards">
        <li v-for="item in items" :key="item.id">
          <component
            :is="KINDS[tab].card"
            :item="item"
            :busy="busyId != null"
            :error="errors[item.id] || ''"
            @approve="decide(item, true)"
            @refuse="(note) => decide(item, false, note)"
          />
        </li>
      </ul>
    </template>
    <div v-else class="card">
      <EmptyState
        type="moderation"
        :message="KINDS[tab].empty()"
        :description="t('moderation.emptyHint')"
      />
    </div>
  </div>
</template>

<script setup>
/**
 * The moderation queue: new records, edits of published ones («было →
 * стало») and requests to delete them. Every decision names the version the moderator saw; when the record
 * has moved on, nothing is done and the list is read again.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import api from '../api'
import { useModerationStore } from '../stores/moderation'
import { useTreeStore } from '../stores/tree'
import { displayName } from '../utils/lineage'
import EmptyState from '../components/ui/EmptyState.vue'
import PendingCard from '../components/moderation/PendingCard.vue'
import EditCard from '../components/moderation/EditCard.vue'
import DeletionCard from '../components/moderation/DeletionCard.vue'

const { t } = useI18n()
const route = useRoute()
const store = useModerationStore()
const tree = useTreeStore()

const tab = computed(() => (['edits', 'deletions'].includes(route.query.tab) ? route.query.tab : 'pending'))
const tabs = computed(() => [
  { key: 'pending', label: t('moderation.tabNew'), count: store.pending },
  { key: 'edits', label: t('moderation.tabEdits'), count: store.edits },
  { key: 'deletions', label: t('moderation.tabDeletions'), count: store.deletions },
])
const count = computed(() => store[tab.value])

const items = ref([])
const loading = ref(false)
const failed = ref(false)
const busyId = ref(null)
const errors = ref({})
const notice = ref('')
const title = ref(null)
const list = ref(null)
let seq = 0

/** Resolves to true when this load's answer is the one on the page. */
async function load() {
  const mine = ++seq
  loading.value = true
  failed.value = false
  try {
    const [{ data }] = await Promise.all([api.get(KINDS[tab.value].list), store.loadCounts()])
    if (mine !== seq) return false
    items.value = Array.isArray(data) ? data : []
    return true
  } catch {
    if (mine === seq) {
      items.value = []
      failed.value = true
    }
    return false
  } finally {
    if (mine === seq) loading.value = false
  }
}

const KINDS = {
  pending: { list: '/admin/pending', card: PendingCard, empty: () => t('moderation.empty') },
  edits: { list: '/admin/edits', card: EditCard, empty: () => t('moderation.emptyEdits') },
  deletions: { list: '/admin/deletions', card: DeletionCard, empty: () => t('moderation.emptyDeletions') },
}

watch(tab, () => {
  items.value = []
  errors.value = {}
  notice.value = ''
  load()
}, { immediate: true })
onBeforeUnmount(() => { seq++ })

const ACTIONS = {
  pending: {
    approve: (id) => `/admin/publish/${id}`,
    refuse: (id) => `/admin/reject/${id}`,
    done: (ok, name) => (ok ? t('moderation.published', { name }) : t('moderation.rejected', { name })),
    failure: (ok) => (ok ? t('moderation.publishFailed') : t('moderation.rejectFailed')),
  },
  edits: {
    approve: (id) => `/admin/edits/${id}/accept`,
    refuse: (id) => `/admin/edits/${id}/revert`,
    done: (ok, name) => (ok ? t('moderation.accepted', { name }) : t('moderation.reverted', { name })),
    failure: (ok) => (ok ? t('moderation.acceptFailed') : t('moderation.revertFailed')),
  },
  deletions: {
    approve: (id) => `/admin/deletions/${id}/approve`,
    refuse: (id) => `/admin/deletions/${id}/refuse`,
    // a child added since would lose its parent unnoticed
    seen: (item) => ({ children: item.children_count ?? 0 }),
    done: (ok, name) => (ok ? t('moderation.deleted', { name }) : t('moderation.kept', { name })),
    failure: (ok) => (ok ? t('moderation.deleteFailed') : t('moderation.keepFailed')),
  },
}

async function decide(item, ok, note = '') {
  if (busyId.value != null) return
  const from = tab.value
  const act = ACTIONS[from]
  const name = displayName(item)
  busyId.value = item.id
  errors.value = {}
  notice.value = ''
  try {
    await api.put((ok ? act.approve : act.refuse)(item.id), { version: item.updated_at, ...(note ? { note } : {}), ...(ok && act.seen?.(item)) })
  } catch (e) {
    busyId.value = null
    if (tab.value !== from) return
    if (e.response?.status === 409) {
      if (!await load()) return // an error or another tab is on the page now
      const still = items.value.some((p) => p.id === item.id)
      // Blocked from restoring: the refreshed card itself says why.
      if (still) errors.value = { [item.id]: e.response.data?.reason ? act.failure(ok) : t('moderation.changed') }
      else notice.value = t('moderation.gone', { name })
    } else {
      errors.value = { [item.id]: act.failure(ok) }
    }
    return
  }
  busyId.value = null
  if (from === 'deletions' && ok) tree.removePersonFromStore(item.id)
  if (tab.value !== from) {
    store.loadCounts()
    return
  }
  const at = items.value.findIndex((p) => p.id === item.id)
  notice.value = act.done(ok, name)
  items.value = items.value.filter((p) => p.id !== item.id)
  // A decision can change other cards (a father was published), and a full
  // page may hide more. An older load still on its way is dropped.
  if (!await load()) return
  await nextTick()
  // The decided card is gone and took the focus with it; a moderator who is
  // already typing elsewhere is left alone.
  if (document.activeElement !== document.body) return
  const cards = list.value?.querySelectorAll('.mod-card__name') || []
  ;(cards[Math.min(Math.max(at, 0), cards.length - 1)] || title.value)?.focus()
}
</script>

<style scoped>
.moderation-page { max-width: 800px; margin: 0 auto; }
.moderation-page h1 { margin: 0 0 16px; font-size: 28px; outline: none; }
.tabs { display: flex; gap: 4px; margin-bottom: 16px; border-bottom: 1px solid var(--line); }
.tab {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 10px 14px; margin-bottom: -1px;
  border-bottom: 2px solid transparent;
  color: var(--text-2); font-size: 15px; font-weight: 600;
}
.tab:hover { color: var(--text); }
.tab.is-active { border-color: var(--accent); color: var(--accent); }
.tab__count {
  min-width: 22px; padding: 1px 7px;
  border-radius: 999px; background: var(--node-branch-bg); color: var(--node-branch-text);
  font-size: 12px; text-align: center;
}
.notice { margin: 0 0 16px; font-size: 14px; color: var(--accent); }
/* kept on the page while empty, or screen readers miss the first message */
.notice:empty { margin: 0; }
.part { margin: 0 0 12px; font-size: 13px; color: var(--text-3); }
.cards { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 16px; }
.state { padding: 40px 20px; text-align: center; color: var(--text-2); }
.state p { margin: 0 0 16px; }
</style>
