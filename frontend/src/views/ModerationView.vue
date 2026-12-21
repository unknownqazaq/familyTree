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

    <p class="notice" role="status" aria-live="polite">{{ message }}</p>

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
            :error="isOnCard && refused.id === item.id ? refused.text : ''"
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
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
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
const notice = ref('')
/**
 * @typedef {{ id: number, tab: string, text: string, named: string, left: string }} Refusal
 *   `text`: for the card itself; `named`: for a place without the card;
 *   `left`: instead of both once the card is not in the queue, empty if the queue is not out of date
 */
/** The last refusal. Where it is said follows from what is on the page, so that no loading can swallow it. */
const refused = shallowRef(null)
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
    const no = refused.value
    if (no?.left && no.tab === tab.value && placeOf(no.id) < 0) refused.value = { ...no, named: no.left }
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

const placeOf = (id) => items.value.findIndex((p) => p.id === id)
const isOnCard = computed(() => !!refused.value && refused.value.tab === tab.value && !failed.value && placeOf(refused.value.id) >= 0)
const message = computed(() => (refused.value && !isOnCard.value ? refused.value.named : notice.value))

function hush() {
  notice.value = ''
  refused.value = null
}
function start() {
  items.value = []
  load()
}
watch(tab, () => {
  // Said a moment ago, with the queue still on its way: it goes along to the other tab.
  if (!loading.value) hush()
  start()
}, { immediate: true })
watch(() => auth.token, () => {
  busyId.value = null // the answer on its way is for the former account: it is dropped
  drafts.clear()
  hush()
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
  hush()
  try {
    await api.put((ok ? act.approve : act.refuse)(item.id), { version: item.updated_at, ...(note ? { note } : {}), ...(ok && act.seen?.(item)) })
  } catch (e) {
    if (auth.token !== token) return
    busyId.value = null
    const isStale = e.response?.status === 409
    // Blocked from restoring: the refreshed card itself says why.
    const text = isStale && !e.response.data?.reason ? t('moderation.changed') : act.failure(ok)
    await refuse({ id: item.id, tab: from, text, named: `${name}. ${text}`, left: isStale ? t('moderation.gone', { name }) : '' })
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

/** Says the refusal first, then reads the queue again if it is out of date. @param {Refusal} refusal */
async function refuse(refusal) {
  if (isLeft) return
  const at = placeOf(refusal.id)
  refused.value = refusal
  if (tab.value !== refusal.tab) {
    store.loadCounts()
    return
  }
  if (refusal.left && await load() && placeOf(refusal.id) < 0) await focusNear(at)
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

/** A card that is gone took the focus with it; a moderator who is already typing elsewhere is left alone. */
async function focusNear(at) {
  await nextTick()
  if (document.activeElement !== document.body) return
  const names = list.value?.querySelectorAll('h2') || []
  ;(names[Math.min(Math.max(at, 0), names.length - 1)] || title.value)?.focus()
}

/** What the server says to a decision of a request. @returns {Omit<Refusal, 'id' | 'tab'>} */
function refusalOf(error, name) {
  const { status, data } = error.response ?? {}
  const gone = t('moderation.request.gone', { name })
  if (status === 404) return { text: gone, named: gone, left: gone }
  const say = (key, left = '') => ({ text: t(key), named: `${t('family.title', { name })}. ${t(key)}`, left })
  const left = t('moderation.request.left', { name })
  if (status === 409) return say('moderation.request.changed', left)
  if (status === 400 && data?.error === 'bad selection') return say('moderation.request.badSelection', left)
  if (status === 400 && data?.error === 'note too long') return say('moderation.request.noteTooLong')
  return say('moderation.request.failed')
}

async function decideRequest(item, { accept, note }) {
  if (busyId.value != null) return
  const from = { tab: tab.value, token: auth.token }
  const name = item.family_name
  busyId.value = item.id
  hush()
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
  if (refusal) {
    await refuse({ id: item.id, tab: from.tab, ...refusal })
    return
  }
  const DONE = { accepted: 'moderation.request.accepted', partial: 'moderation.request.partial', declined: 'moderation.request.declined' }
  const done = t(DONE[status] ?? DONE.accepted, { name })
  drafts.delete(item.id)
  if (tab.value !== from.tab) {
    notice.value = done
    store.loadCounts()
    return
  }
  await takeOut(item.id, done)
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
  /* one row that scrolls sideways: on a narrow phone the fourth tab would wrap alone */
  .tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin: 0 -14px 16px; padding: 0 14px; }
  .tabs::-webkit-scrollbar { display: none; }
  .tab { min-height: 44px; flex-shrink: 0; white-space: nowrap; }
}
</style>
