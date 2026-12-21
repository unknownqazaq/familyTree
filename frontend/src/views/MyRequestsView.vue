<template>
  <div class="mine">
    <h1 ref="title" tabindex="-1">{{ t('requests.title') }}</h1>

    <div v-if="requests.length" class="mine__filters" role="group" :aria-label="t('requests.filter')">
      <button
        v-for="f in filters"
        :key="f.key"
        type="button"
        class="mine__filter"
        :aria-pressed="filter === f.key ? 'true' : 'false'"
        @click="filter = f.key"
      >{{ f.label }} {{ f.count }}</button>
    </div>

    <!-- Stays on the page while empty, or screen readers miss the first message. -->
    <p class="mine__notice" role="status" aria-live="polite">{{ notice }}</p>

    <div v-if="failed" class="card mine__state">
      <p role="alert">{{ t('requests.loadFailed') }}</p>
      <button type="button" class="btn btn-primary" @click="load">{{ t('tree.retry') }}</button>
    </div>
    <p v-else-if="loading && !requests.length" class="mine__state">{{ t('common.loading') }}</p>
    <div v-else-if="!requests.length" class="card">
      <EmptyState :message="t('requests.empty')" :description="t('requests.emptyHint')" action-to="/tree" :action-label="t('home.viewTree')" />
    </div>
    <p v-else-if="!cards.length" class="mine__state">{{ t(filter === 'open' ? 'requests.emptyOpen' : 'requests.emptyDecided') }}</p>

    <ul v-else ref="list" class="mine__cards">
      <li v-for="card in cards" :key="card.id">
        <article class="card request" :aria-labelledby="`request-${card.id}`" :aria-busy="busy && asked?.id === card.id ? 'true' : undefined">
          <header class="request__head">
            <div class="request__heading">
              <h2 :id="`request-${card.id}`" class="request__name" tabindex="-1">{{ t('family.title', { name: card.family_name }) }}</h2>
              <p class="request__date">{{ sentAt(t, locale, card.created_at) }}</p>
            </div>
            <p class="request__marks">
              <span v-if="fresh.has(card.id)" class="request__fresh">{{ t('requests.fresh') }}</span>
              <span :class="['request__status', `request__status--${card.state.tone}`]">{{ card.state.text }}</span>
            </p>
          </header>

          <section v-for="part in card.parts" :key="part.key" :class="['request__part', `request__part--${part.key}`]">
            <h3 v-if="part.title" :class="['request__title', `request__title--${part.key}`]">{{ part.title }}</h3>
            <template v-for="family in part.families" :key="`${family.id}-${family.name}`">
              <p v-if="card.isWide" class="request__family">{{ t('family.title', { name: family.name }) }}</p>
              <ul class="request__lines">
                <li v-for="line in family.lines" :key="line.key"><ChangeLine class="request__line" :line="line" /></li>
              </ul>
            </template>
          </section>
          <button
            v-if="card.isLong"
            type="button"
            class="btn btn-ghost request__more"
            :aria-expanded="unfolded.has(card.id) ? 'true' : 'false'"
            @click="toggle(card.id)"
          >{{ unfolded.has(card.id) ? t('common.showLess') : t('requests.showAll', { n: card.total }) }}</button>

          <p v-if="card.note" class="request__answer"><strong>{{ t('requests.answer') }}</strong> {{ card.note }}</p>
          <p v-if="card.family_id == null" class="request__gone">{{ t('requests.familyGone') }}</p>
          <p v-if="errors[card.id]" class="error-msg request__error" role="alert">{{ errors[card.id] }}</p>

          <div v-if="card.isOpen || card.family_id != null || card.toCorrect.length" class="request__actions">
            <template v-if="card.family_id != null">
              <router-link v-if="card.isOpen" class="btn btn-ghost" :to="{ name: 'tree-family', params: { id: card.family_id } }">{{ t('family.edit') }}</router-link>
              <router-link v-else class="btn btn-ghost" :to="{ name: 'tree-person', params: { id: card.family_id } }">{{ t('requests.showInTree') }}</router-link>
            </template>
            <router-link
              v-for="family in card.toCorrect"
              :key="family.id"
              class="btn btn-ghost"
              :to="{ name: 'tree-family', params: { id: family.id }, query: { from: card.id } }"
            >{{ card.toCorrect.length > 1 ? t('requests.fixFamily', { name: family.name }) : t('requests.fix') }}</router-link>
            <button v-if="card.isOpen" type="button" class="btn btn-ghost request__withdraw" @click="ask(card)">{{ t('requests.withdraw') }}</button>
          </div>
        </article>
      </li>
    </ul>

    <ConfirmDialog
      :open="!!asked"
      :title="t('requests.withdrawTitle')"
      :message="question"
      :confirm-label="t('requests.withdraw')"
      danger
      :busy="busy"
      @confirm="withdraw"
      @cancel="asked = null"
    />
  </div>
</template>

<script setup>
/**
 * «Мои заявки»: what the user has asked for, what a moderator has answered, and
 * the ways on: change or withdraw an open request, correct and send again what
 * was declined.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import api from '../api'
import { useRequestsStore } from '../stores/requests'
import { useTreeStore } from '../stores/tree'
import { byFamily, familiesToCorrect, newPeople, requestLines, requestStatus, sentAt } from '../utils/requests'
import ChangeLine from '../components/requests/ChangeLine.vue'
import ConfirmDialog from '../components/ui/ConfirmDialog.vue'
import EmptyState from '../components/ui/EmptyState.vue'

/** More changes than this are folded, and so are more names in the question. */
const FOLD_AT = 10

const { t, locale } = useI18n()
const store = useRequestsStore()
const tree = useTreeStore()

const requests = ref([])
const loading = ref(false)
const failed = ref(false)
const filter = ref('all')
/** Answers that were new when this page was opened: marked until the user leaves. */
const fresh = ref(new Set())
const unfolded = ref(new Set())
const notice = ref('')
const errors = ref({})
const title = ref(null)
const list = ref(null)
let seq = 0
let alive = true

/** Resolves to true when this load's answer is the one on the page. */
async function load() {
  const mine = ++seq
  loading.value = true
  failed.value = false
  try {
    const { data } = await api.get('/requests')
    if (mine !== seq) return false
    requests.value = Array.isArray(data) ? data : []
  } catch {
    if (mine === seq) {
      requests.value = []
      failed.value = true
    }
    return false
  } finally {
    if (mine === seq) loading.value = false
  }
  requests.value.filter((r) => !r.seen).forEach((r) => fresh.value.add(r.id))
  await tellSeen()
  return mine === seq
}

/** The server marks all the answers at once: told only when none of them is hidden by the filter. */
async function tellSeen() {
  await nextTick()
  const unseen = requests.value.filter((r) => !r.seen)
  if (!alive || !unseen.length || !unseen.every(FILTERS[filter.value])) return
  unseen.forEach((r) => { r.seen = true })
  store.markSeen()
}
watch(filter, tellSeen)
load()
onBeforeUnmount(() => {
  alive = false
  seq++
})

// ─── What is shown ───────────────────────────────────────────────────────────
const isOpen = (request) => request.status === 'open'
const FILTERS = { all: () => true, open: isOpen, decided: (r) => !isOpen(r) }
const filters = computed(() =>
  Object.entries(FILTERS).map(([key, test]) => ({ key, label: t(`requests.${key}`), count: requests.value.filter(test).length })))

const cards = computed(() => requests.value.filter(FILTERS[filter.value]).map(cardOf))

function cardOf(request) {
  const lines = requestLines(t, request)
  const isFolded = !unfolded.value.has(request.id)
  const partOf = (key, some) => ({
    key,
    title: request.status === 'partial' ? t(`requests.${key}`) : '',
    size: some.length,
    families: byFamily(isFolded ? some.slice(0, FOLD_AT) : some),
  })
  const declined = lines.filter((l) => l.result === 'declined')
  const parts = [
    partOf('accepted', lines.filter((l) => l.result !== 'declined')),
    partOf('declined', declined),
  ].filter((part) => part.size)
  return {
    ...request,
    state: requestStatus(t, request),
    isOpen: isOpen(request),
    parts,
    total: lines.length,
    isLong: parts.some((part) => part.size > FOLD_AT),
    isWide: byFamily(lines).length > 1,
    toCorrect: familiesToCorrect(lines),
  }
}

function toggle(id) {
  if (!unfolded.value.delete(id)) unfolded.value.add(id)
}

// ─── Withdrawing ─────────────────────────────────────────────────────────────
/** The request the question is about. */
const asked = ref(null)
const busy = ref(false)

const question = computed(() => {
  if (!asked.value) return ''
  const names = newPeople(asked.value)
  const shown = names.slice(0, FOLD_AT).join(', ')
  const more = names.length - FOLD_AT
  return [
    `${t('family.title', { name: asked.value.family_name })}.`,
    names.length && t('requests.withdrawPeople', { names: more > 0 ? t('requests.withdrawMore', { names: shown, n: more }) : shown }),
    asked.value.items.some((i) => i.action !== 'add') && t('requests.withdrawEdits'),
    t('requests.withdrawForGood'),
  ].filter(Boolean).join(' ')
})

function ask(request) {
  errors.value = {}
  notice.value = ''
  asked.value = request
}

/** What the server says to a withdrawal, and whether the list is out of date then. */
function refusalOf(error) {
  const { status, data } = error.response ?? {}
  if (status === 404) return { text: t('requests.gone'), isStale: true }
  if (status === 409) {
    if (data?.error === 'has others') return { text: t('requests.hasOthers', { names: (data.names ?? []).join(', ') }) }
    if (data?.error === 'request closed') return { text: t('requests.closed'), isStale: true }
    return { text: t('requests.changed'), isStale: true }
  }
  return { text: t('requests.withdrawFailed') }
}

async function withdraw() {
  const request = asked.value
  if (!request || busy.value) return
  const at = cards.value.findIndex((c) => c.id === request.id)
  busy.value = true
  let refusal = null
  try {
    await api.delete(`/requests/${request.id}`)
  } catch (e) {
    refusal = refusalOf(e)
  }
  if (!refusal) refreshTree(request)
  if (!alive) return
  busy.value = false
  asked.value = null
  if (!refusal) {
    requests.value = requests.value.filter((r) => r.id !== request.id)
    notice.value = t('requests.withdrawn', { name: request.family_name })
  } else {
    if (refusal.isStale) await load()
    if (!alive) return
    const now = requests.value.find((r) => r.id === request.id)
    if (now) {
      errors.value = { [now.id]: refusal.text }
      // Decided by now: hidden by the filter it would look withdrawn.
      if (!FILTERS[filter.value](now)) filter.value = 'all'
    } else notice.value = refusal.text
  }
  await nextTick()
  // The card may have taken the focus with it.
  if (document.activeElement !== document.body) return
  const names = list.value?.querySelectorAll('.request__name') ?? []
  const own = [...names].find((el) => el.id === `request-${request.id}`)
  ;(own ?? names[Math.min(Math.max(at, 0), names.length - 1)] ?? title.value)?.focus()
}

/** The new people are gone from the tree that is kept in memory, the others are back in their places. */
function refreshTree(request) {
  const states = request.items.filter((i) => i.action === 'add' || i.action === 'readd').flatMap((i) => [i.before, i.after])
  const loaded = new Set(tree.persons.map((p) => p.id))
  const parents = [...new Set(states.map((s) => s?.parent_id))].filter((id) => loaded.has(id))
  // On a failure the store reads them the next time the branch is opened.
  if (parents.length) tree.refreshChildren(parents).catch(() => {})
}
</script>

<style scoped>
.mine { max-width: 868px; margin: 0 auto; padding: 32px 24px 48px; }
.mine h1 { margin: 0 0 16px; font-size: 30px; outline: none; }
.mine__filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }
.mine__filter {
  min-height: 36px;
  padding: 6px 14px;
  border: 0;
  border-radius: 999px;
  background: var(--line);
  color: var(--text);
  font: 500 14px var(--font);
  cursor: pointer;
}
.mine__filter[aria-pressed='true'] { background: var(--text); color: var(--bg); font-weight: 600; }
.mine__notice { margin: 0 0 16px; font-size: 14px; color: var(--accent); }
.mine__notice:empty { margin: 0; }
.mine__state { padding: 40px 20px; text-align: center; color: var(--text-2); }
.mine__state p { margin: 0 0 16px; }
.mine__cards { display: flex; flex-direction: column; gap: 16px; list-style: none; }

.request { display: flex; flex-direction: column; gap: 12px; margin-bottom: 0; padding: 20px 22px; box-shadow: none; }
.request__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px 16px; }
.request__heading { min-width: 0; }
.request__name { font-size: 19px; overflow-wrap: anywhere; outline: none; }
.request__date { margin-top: 2px; font-size: 14px; color: var(--text-2); }
.request__marks { flex: none; display: flex; flex-wrap: wrap; gap: 6px; }
.request__status, .request__fresh { padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.request__status--add { background: var(--mark-add-badge); color: var(--mark-add-text); }
.request__status--edit { background: var(--mark-edit-badge); color: var(--mark-edit-text); }
.request__status--delete { background: var(--mark-delete-badge); color: var(--mark-delete-text); }
.request__fresh { background: var(--accent); color: var(--accent-contrast); }

.request__part { display: flex; flex-direction: column; gap: 6px; }
.request__title { font-size: 14px; font-weight: 600; }
.request__title--accepted { color: var(--mark-add-text); }
.request__title--declined { color: var(--mark-delete-text); }
.request__family { font-size: 13px; color: var(--text-2); overflow-wrap: anywhere; }
.request__lines { display: flex; flex-direction: column; gap: 6px; list-style: none; }
.request__lines .request__line { padding: 0; border: 0; border-radius: 0; background: none; }
/* What was not accepted must not look like something new in the tree. */
.request__part--declined :deep(.change__action), .request__part--declined :deep(ins) { color: var(--text-2); }
.request__more { align-self: flex-start; }
.request__answer {
  padding: 10px 14px;
  border-radius: 8px;
  background: var(--bg-2);
  font-size: 14px;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.request__gone { font-size: 14px; color: var(--text-2); }
.request__error { margin: 0; font-size: 14px; overflow-wrap: anywhere; }
.request__actions { display: flex; flex-wrap: wrap; gap: 8px; }
.request__actions .btn { min-height: 44px; max-width: 100%; overflow-wrap: anywhere; }
.request__withdraw, .request__withdraw:hover { color: var(--mark-delete-text); border-color: var(--mark-delete-line); }

@media (max-width: 640px) {
  .mine { padding: 20px 14px 32px; }
  .mine h1 { font-size: 26px; }
  .mine__filter { min-height: 44px; }
  .request { padding: 16px; }
  .request__head { flex-direction: column; }
  .request__line { gap: 0; }
  .request__actions .btn, .request__more { flex: 1 1 auto; min-height: 44px; }
}
</style>
