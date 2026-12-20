<template>
  <div class="moderation-page">
    <h1 ref="title" tabindex="-1">{{ t('moderation.title') }}</h1>

    <nav class="tabs" :aria-label="t('moderation.title')">
      <router-link
        v-for="x in tabs"
        :key="x.key"
        :to="{ path: '/moderation', query: x.key === 'requests' ? {} : { tab: x.key } }"
        replace
        :class="['tab', { 'is-active': tab === x.key }]"
        :aria-current="tab === x.key ? 'page' : undefined"
      >{{ x.count ? `${x.label} ${x.count}` : x.label }}</router-link>
    </nav>

    <p class="notice" role="status" aria-live="polite">{{ notice }}</p>

    <div v-if="failed" class="card state">
      <p role="alert">{{ t('moderation.loadFailed') }}</p>
      <button type="button" class="btn btn-primary" @click="load">{{ t('tree.retry') }}</button>
    </div>
    <p v-else-if="loading && !items.length" class="state">{{ t('moderation.loading') }}</p>
    <!-- Only hidden after a failure: what is typed in the cards must not be lost. -->
    <div v-if="items.length" v-show="!failed">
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
            v-bind="tab === 'requests' ? { draft: drafts.get(item.id) } : {}"
            @decide="(choice) => decideRequest(item, choice)"
            @draft="(draft) => drafts.set(item.id, draft)"
          />
        </li>
      </ul>
    </div>
    <div v-else-if="!failed && !loading" class="card">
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
 * The moderation queue: change requests, new records, edits of published ones
 * («было → стало») and requests to delete them. Every decision names the
 * version the moderator saw; when the record has moved on, nothing is done and
 * the list is read again.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import api from '../api'
import { useAuthStore } from '../stores/auth'
import { useModerationStore } from '../stores/moderation'
import { useRequestsStore } from '../stores/requests'
import { useTreeStore } from '../stores/tree'
import { displayName } from '../utils/lineage'
import { outcomeOf, touchedParents } from '../utils/requestReview'
import EmptyState from '../components/ui/EmptyState.vue'
import RequestCard from '../components/moderation/RequestCard.vue'
import PendingCard from '../components/moderation/PendingCard.vue'
import EditCard from '../components/moderation/EditCard.vue'
import DeletionCard from '../components/moderation/DeletionCard.vue'

const { t } = useI18n()
const route = useRoute()
const auth = useAuthStore()
const store = useModerationStore()
const myRequests = useRequestsStore()
const tree = useTreeStore()

const tab = computed(() => (['pending', 'edits', 'deletions'].includes(route.query.tab) ? route.query.tab : 'requests'))
const tabs = computed(() => [
  { key: 'requests', label: t('moderation.tabRequests'), count: store.requests },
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
let isLeft = false
/** Answers and ticks of the requests by id: they outlive a visit to another tab. */
const drafts = new Map()

/** Resolves to true when this load's answer is the one on the page. */
async function load() {
  const own = ++seq
  loading.value = true
  failed.value = false
  try {
    const [{ data }] = await Promise.all([api.get(KINDS[tab.value].list), store.loadCounts()])
    if (own !== seq) return false
    items.value = Array.isArray(data) ? data : []
    return true
  } catch {
    if (own === seq) failed.value = true
    return false
  } finally {
    if (own === seq) loading.value = false
  }
}

const KINDS = {
  requests: { list: '/admin/requests', card: RequestCard, empty: () => t('moderation.emptyRequests') },
  pending: { list: '/admin/pending', card: PendingCard, empty: () => t('moderation.empty') },
  edits: { list: '/admin/edits', card: EditCard, empty: () => t('moderation.emptyEdits') },
  deletions: { list: '/admin/deletions', card: DeletionCard, empty: () => t('moderation.emptyDeletions') },
}

function start() {
  items.value = []
  errors.value = {}
  notice.value = ''
  load()
}
watch(tab, start, { immediate: true })
watch(() => auth.token, () => {
  busyId.value = null // the answer on its way is for the former account: it is dropped
  drafts.clear()
  start()
}, { flush: 'sync' })
onBeforeUnmount(() => {
  isLeft = true
  seq++
})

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
  const { token } = auth
  const name = displayName(item)
  busyId.value = item.id
  errors.value = {}
  notice.value = ''
  try {
    await api.put((ok ? act.approve : act.refuse)(item.id), { version: item.updated_at, ...(note ? { note } : {}), ...(ok && act.seen?.(item)) })
  } catch (e) {
    if (auth.token !== token) return
    busyId.value = null
    if (tab.value !== from) {
      notice.value = `${name}. ${e.response?.status === 409 && !e.response.data?.reason ? t('moderation.changed') : act.failure(ok)}`
      store.loadCounts()
      return
    }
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
  if (auth.token !== token) return
  busyId.value = null
  if (from === 'deletions' && ok) tree.removePersonFromStore(item.id)
  if (tab.value !== from) {
    notice.value = act.done(ok, name)
    store.loadCounts()
    return
  }
  await takeOut(item.id, act.done(ok, name))
}

/** The card is decided: says so and reads the queue again. */
async function takeOut(id, said) {
  const at = placeOf(id)
  notice.value = said
  items.value = items.value.filter((p) => p.id !== id)
  // A decision can change other cards (a father was published), and a full
  // page may hide more. An older load still on its way is dropped.
  if (await load()) await focusNear(at)
}

const placeOf = (id) => items.value.findIndex((p) => p.id === id)

/** A card that is gone took the focus with it; a moderator who is already typing elsewhere is left alone. */
async function focusNear(at) {
  await nextTick()
  if (document.activeElement !== document.body) return
  const names = list.value?.querySelectorAll('h2') || []
  ;(names[Math.min(Math.max(at, 0), names.length - 1)] || title.value)?.focus()
}

/** What the server says to a decision of a request, and whether the queue is out of date then. */
function refusalOf(error, name) {
  const { status, data } = error.response ?? {}
  if (status === 409) return { text: t('moderation.request.changed'), left: 'moderation.request.left' }
  if (status === 404) return { text: t('moderation.request.gone', { name }), left: 'moderation.request.gone' }
  if (status === 400 && data?.error === 'bad selection') return { text: t('moderation.request.badSelection'), left: 'moderation.request.left' }
  if (status === 400 && data?.error === 'note too long') return { text: t('moderation.request.noteTooLong') }
  return { text: t('moderation.request.failed') }
}

async function decideRequest(item, { accept, note }) {
  if (busyId.value != null) return
  const from = { tab: tab.value, token: auth.token }
  const name = item.family_name
  busyId.value = item.id
  errors.value = {}
  notice.value = ''
  let status = ''
  let refusal = null
  try {
    const { data } = await api.put(`/admin/requests/${item.id}`, { version: item.version, accept, ...(note ? { note } : {}) })
    status = outcomeOf(data?.status, item.items, accept)
  } catch (e) {
    refusal = refusalOf(e, name)
  }
  if (auth.token !== from.token) return
  if (!refusal) refreshShown(item)
  if (isLeft) return
  busyId.value = null
  const DONE = { accepted: 'moderation.request.accepted', partial: 'moderation.request.partial', declined: 'moderation.request.declined' }
  const done = refusal ? '' : t(DONE[status] ?? DONE.accepted, { name })
  if (done) drafts.delete(item.id)
  if (tab.value !== from.tab) {
    const isNamed = refusal?.left === 'moderation.request.gone'
    notice.value = done || (isNamed ? refusal.text : `${t('family.title', { name })}. ${refusal.text}`)
    store.loadCounts()
    return
  }
  if (done) {
    await takeOut(item.id, done)
    return
  }
  const at = placeOf(item.id)
  const isRead = !refusal.left || await load()
  // Another tab, or a newer load, is on the page now. After a failure the card
  // is only hidden: it says so once the queue can be read.
  if (!isRead && !(failed.value && tab.value === from.tab)) return
  if (placeOf(item.id) >= 0) {
    errors.value = { [item.id]: refusal.text }
    return
  }
  notice.value = t(refusal.left, { name })
  await focusNear(at)
}

/** The tree kept in memory, and the number in the menu when the moderator is the author. */
function refreshShown(request) {
  const loaded = new Set(tree.persons.map((p) => p.id))
  const parents = touchedParents(request).filter((id) => loaded.has(id))
  // On a failure the store reads them the next time the branch is opened.
  if (parents.length) tree.refreshChildren(parents).catch(() => {})
  if (request.author && request.author.id === auth.user?.id) myRequests.loadUnseen()
}
</script>

<style scoped>
.moderation-page { max-width: 868px; margin: 0 auto; padding: 32px 24px 48px; }
.moderation-page h1 { margin: 0 0 16px; font-size: 28px; outline: none; }
.tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }
.tab {
  display: inline-flex; align-items: center;
  min-height: 36px; padding: 6px 14px;
  border-radius: 999px; background: var(--line);
  color: var(--text); font-size: 14px; font-weight: 500;
}
.tab:hover { color: var(--text); }
.tab.is-active { background: var(--text); color: var(--bg); font-weight: 600; }
.notice { margin: 0 0 16px; font-size: 14px; color: var(--accent); }
/* kept on the page while empty, or screen readers miss the first message */
.notice:empty { margin: 0; }
.part { margin: 0 0 12px; font-size: 13px; color: var(--text-3); }
.cards { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 16px; }
.state { padding: 40px 20px; text-align: center; color: var(--text-2); }
.state p { margin: 0 0 16px; }
@media (max-width: 640px) {
  .moderation-page { padding: 20px 14px 32px; }
  .tab { min-height: 44px; }
}
</style>
