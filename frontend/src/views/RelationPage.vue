<template>
  <div class="relation">
    <h1 class="relation__title">{{ t('relation.title') }}</h1>

    <section class="card relation__picker">
      <div v-for="key in ['a', 'b']" :key="key" class="relation__field" :class="`relation__field--${key}`">
        <span class="relation__label" aria-hidden="true">{{ t(key === 'a' ? 'relation.first' : 'relation.second') }}</span>
        <PersonPicker
          v-model="slots[key].text"
          :label="t(key === 'a' ? 'relation.first' : 'relation.second')"
          :placeholder="t('search.overlayPlaceholder')"
          @select="onSelect(key, $event)"
        />
        <p v-if="slots[key].state === 'notFound'" class="relation__field-error" role="alert">
          {{ t('tree.notFound') }}
        </p>
        <p v-else-if="slots[key].state === 'error'" class="relation__field-error" role="alert">
          <span>{{ t('profile.loadFailed') }}</span>
          <button type="button" class="relation__retry" @click="resolveSlot(key, slots[key].id)">
            {{ t('tree.retry') }}
          </button>
        </p>
      </div>

      <button
        type="button"
        class="btn btn-ghost relation__swap"
        :aria-label="t('relation.swap')"
        :title="t('relation.swap')"
        @click="swap"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7 7h13l-4-4" /><path d="M17 17H4l4 4" />
        </svg>
      </button>
    </section>

    <section v-if="phase !== 'idle' && phase !== 'missing'" class="card relation__result" :aria-busy="phase === 'loading' ? 'true' : undefined">
      <p v-if="phase === 'loading'" class="relation__status" role="status">
        <span class="relation__spinner" aria-hidden="true"></span>
        {{ t('relation.searching') }}
      </p>

      <div v-else-if="phase === 'error'" class="relation__error" role="alert">
        <span>{{ t('relation.loadFailed') }}</span>
        <button type="button" class="relation__retry" @click="retry">{{ t('tree.retry') }}</button>
      </div>

      <template v-else-if="relation">
        <p v-if="relation.kind === 'same'" class="relation__message">{{ sameMessage }}</p>
        <p v-else-if="relation.kind === 'none'" class="relation__message">{{ t('relation.none') }}</p>
        <template v-else>
          <h2 v-if="kin" class="relation__headline relation__headline--kin">
            <i18n-t :keypath="kin.keypath" scope="global" tag="span">
              <template #a><strong>{{ nameA }}</strong></template>
              <template #b><strong>{{ nameB }}</strong></template>
              <template #term>{{ kin.term }}</template>
              <template #termA>{{ kin.termA }}</template>
              <template #termB>{{ kin.termB }}</template>
            </i18n-t>
          </h2>
          <h2 v-else-if="!(isPhone && summary)" class="relation__headline">{{ headline }}</h2>
          <p v-for="note in spouseNotes" :key="note" class="relation__spouses">{{ note }}</p>
          <p v-if="viaMother" class="relation__via-mother">{{ viaMother }}</p>
          <p v-if="isPhone && shortSummary" class="relation__summary">
            <i18n-t keypath="relation.summaryShort" scope="global" tag="span">
              <template #lca><strong>{{ relation.lca.name }}</strong></template>
              <template #gen>{{ shortSummary.gen }}</template>
              <template #downA>{{ shortSummary.downA }}</template>
              <template #downB>{{ shortSummary.downB }}</template>
            </i18n-t>
          </p>
          <p v-else-if="summary" class="relation__summary">{{ summary }}</p>
          <p v-if="jeti" class="relation__jeti">{{ t(`kin.jeti.${jeti}`) }}</p>
          <router-link
            v-if="isPhone && relation.kind === 'common'"
            :to="'/person/' + relation.lca.id"
            class="relation__lca-pill"
            :title="relation.lca.name"
          >
            {{ relation.lca.name }}
          </router-link>
          <div class="relation__table-wrap">
            <RelationTable
              :relation="relation"
              :name-a="nameA"
              :name-b="nameB"
              :show-gen="showGen"
              :a-id="tableIds.a"
              :b-id="tableIds.b"
              :compact="isPhone"
            />
          </div>
        </template>

        <div class="relation__actions">
          <button type="button" class="btn btn-primary relation__share" @click="onShare">{{ t('relation.share') }}</button>
          <router-link :to="`/tree/${computedIds.a}`" class="btn btn-ghost">{{ isPhone ? t('profile.openInTreeShort') : t('relation.openTree') }}</router-link>
          <button v-if="!isPhone" type="button" class="btn btn-ghost relation__reset" @click="reset">{{ t('relation.reset') }}</button>
        </div>
      </template>
    </section>

    <div class="relation__toast-region" role="status" aria-live="polite">
      <p v-if="toast" class="relation__toast">{{ toast }}</p>
    </div>
  </div>
</template>

<script setup>
/**
 * «Как мы связаны» (/relation?a=&b=): two people picked by search (ids in the
 * query), their ancestor chains loaded through the shared store cache, and
 * the common ancestor with a generation table. The query is the state: a
 * link with both ids opens straight on the result. Ids that are not
 * positive integers are ignored and never requested.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useTreeStore } from '../stores/tree'
import { buildPersonById } from '../utils/treeUtils'
import { buildLineage, displayName, isWife } from '../utils/lineage'
import { computeRelation } from '../utils/relation'
import { genderOf, jetiAta, kinship, kinTermParams } from '../utils/kinship'
import { parseId } from '../utils/treeNav'
import { shareLink } from '../utils/share'
import PersonPicker from '../components/search/PersonPicker.vue'
import RelationTable from '../components/relation/RelationTable.vue'

const PHONE_QUERY = '(max-width: 640px)'
const TOAST_MS = 2000
const ROUTE_NAME = 'relation'

const route = useRoute()
const router = useRouter()
const treeStore = useTreeStore()
const { t } = useI18n()

/** Query value → id, or null (absent or not a positive integer). */
function queryId(raw) {
  const id = parseId(raw)
  return Number.isNaN(id) ? null : id
}

const personById = computed(() => buildPersonById(treeStore.persons))
/** Records picked in a search or fetched for a field name (not in the tree store). */
const known = new Map()

// ─── Fields ──────────────────────────────────────────────────────────────────
/** state: 'empty' | 'loading' | 'ok' | 'notFound' | 'error' */
const makeSlot = () => ({ id: null, text: '', state: 'empty', seq: 0 })
const slots = reactive({ a: makeSlot(), b: makeSlot() })

/** Show the name for `id` in field `key`: from the store, else one request. */
async function resolveSlot(key, id) {
  const slot = slots[key]
  const mine = ++slot.seq
  slot.id = id
  if (id == null) {
    slot.text = ''
    slot.state = 'empty'
    return
  }
  const cached = personById.value.get(id) ?? known.get(id)
  if (cached) {
    slot.text = cached.name
    slot.state = 'ok'
    return
  }
  slot.text = ''
  slot.state = 'loading'
  const { status, person } = await treeStore.fetchPersonResult(id)
  if (mine !== slot.seq) return
  if (status === 'ok') {
    known.set(id, person)
    slot.text = person.name
    slot.state = 'ok'
  } else {
    slot.state = status
  }
}

function onSelect(key, person) {
  known.set(person.id, person)
  router.replace({ query: { ...route.query, [key]: String(person.id) } })
}

function swap() {
  const query = {}
  if (slots.b.id != null) query.a = String(slots.b.id)
  if (slots.a.id != null) query.b = String(slots.a.id)
  router.replace({ query })
}

function reset() {
  router.replace({ query: {} })
}

// ─── Relation ────────────────────────────────────────────────────────────────
/** 'idle' (fewer than two ids) | 'loading' | 'error' | 'missing' (a person is not visible) | 'done' */
const phase = ref('idle')
const relation = ref(null)
/** Both lines reach the root, so positions are real generation numbers. */
const showGen = ref(false)
/** The ids the current result belongs to. */
const computedIds = reactive({ a: null, b: null })
let computeSeq = 0

async function chainStatus(id) {
  try {
    return await treeStore.loadAncestorChain(id)
  } catch {
    return 'error'
  }
}

async function compute(a, b) {
  const mine = ++computeSeq
  computedIds.a = a
  computedIds.b = b
  phase.value = 'loading'
  relation.value = null
  const statuses = await Promise.all([chainStatus(a), chainStatus(b)])
  if (mine !== computeSeq) return
  const byId = buildPersonById(treeStore.persons)
  const lineA = buildLineage(a, byId)
  const lineB = buildLineage(b, byId)
  // The person themself is hidden or deleted (404): the field says so, no
  // result. This goes before 'error': a retry could never succeed for them.
  const gone = (status, line) => status === 'hidden' && !line.length
  if (gone(statuses[0], lineA) || gone(statuses[1], lineB)) {
    phase.value = 'missing'
    return
  }
  if (statuses.includes('error') || !lineA.length || !lineB.length) {
    phase.value = 'error'
    return
  }
  relation.value = computeRelation(lineA, lineB)
  showGen.value = statuses.every((s) => s === 'root')
  phase.value = 'done'
  // A field whose own name request failed can take the name from the line.
  for (const [key, id] of [['a', a], ['b', b]]) {
    const slot = slots[key]
    if (slot.id === id && slot.state !== 'ok') {
      slot.seq++
      slot.text = byId.get(id).name
      slot.state = 'ok'
    }
  }
}

function clearResult() {
  computeSeq++
  computedIds.a = null
  computedIds.b = null
  phase.value = 'idle'
  relation.value = null
}

function retry() {
  if (computedIds.a != null && computedIds.b != null) compute(computedIds.a, computedIds.b)
}

/**
 * A wife is the direct ancestor of the other person through her own son:
 * the relation is an `ancestor` one (computed from her husband), the
 * ancestor side is the wife (`aIsWife`/`bIsWife`), and the first row below
 * the husband carries her as the descendant's `aMother`/`bMother`.
 * @returns {'a'|'b'|null} her side
 */
const motherSide = computed(() => {
  const r = relation.value
  if (r?.kind !== 'ancestor') return null
  const [side, wifeId, otherSide, isW] =
    r.ancestor === 'a' ? ['a', computedIds.a, 'b', r.aIsWife] : ['b', computedIds.b, 'a', r.bIsWife]
  if (!isW) return null
  const mother = r.rows[1]?.[otherSide + 'Mother']
  return mother && mother.id === wifeId ? side : null
})

/**
 * Who each side's line ends at. Wives are stripped before computing, so a
 * wife's line ends at her husband: he is named in the sentences and the
 * table, and a separate «{wife} — жена {husband}» line says who she is.
 * The exception is the branch mother of the other person's line
 * (`motherSide`), who is the subject of her own sentence.
 */
const sides = computed(() => {
  const r = relation.value
  const out = {}
  for (const key of ['a', 'b']) {
    const id = computedIds[key]
    const p = personById.value.get(id)
    const husband =
      r?.[key + 'IsWife'] && motherSide.value !== key && isWife(p) ? personById.value.get(p.parent_id) : null
    out[key] = husband
      ? { id: husband.id, name: displayName(husband), wife: { wife: displayName(p), husband: husband.name } }
      : { id, name: p ? displayName(p) : '', wife: null }
  }
  return out
})
const nameA = computed(() => sides.value.a.name)
const nameB = computed(() => sides.value.b.name)
/** Table highlight: the person, or the husband standing in for a wife. */
const tableIds = computed(() => ({ a: sides.value.a.id, b: sides.value.b.id }))
/** «Күнбөпе — жена 18.Жанжігіт» for each wife whose husband stands in for her. */
const spouseNotes = computed(() => {
  const r = relation.value
  if (r?.kind !== 'ancestor' && r?.kind !== 'common') return []
  return ['a', 'b'].map((k) => sides.value[k].wife).filter(Boolean).map((w) => t('relation.spouses', w))
})

const motherOfLine = computed(() => {
  const side = motherSide.value
  if (!side) return null
  const other = side === 'a' ? 'b' : 'a'
  return { a: displayName(personById.value.get(computedIds[side])), b: sides.value[other].name }
})

/**
 * `same` also comes out for a wife and her own husband (wives are stripped),
 * and for two wives of one husband: say so instead of «the same person».
 */
const sameMessage = computed(() => {
  const r = relation.value
  const { a, b } = computedIds
  if (r?.kind !== 'same' || a === b || (!r.aIsWife && !r.bIsWife)) return t('relation.same')
  const pa = personById.value.get(a)
  const pb = personById.value.get(b)
  const husband = (w) => personById.value.get(w?.parent_id)?.name ?? ''
  if (r.aIsWife && r.bIsWife) {
    return t('relation.coWives', { a: displayName(pa), b: displayName(pb), husband: husband(pa) })
  }
  const [wife, w] = r.aIsWife ? [pa, pa] : [pb, pb]
  return t('relation.spouses', { wife: displayName(wife), husband: husband(w) })
})

const viaMother = computed(() => {
  const m = relation.value?.kind === 'common' ? relation.value.lcaMother : null
  return m ? t('relation.viaMother', { name: displayName(m) }) : ''
})

const headline = computed(() => {
  const r = relation.value
  if (r?.kind === 'common') return t('relation.headline', { a: nameA.value, b: nameB.value, lca: r.lca.name })
  if (motherOfLine.value) return t('relation.motherOfLine', motherOfLine.value)
  if (r?.kind === 'ancestor') {
    const [x, y] = r.ancestor === 'a' ? [nameA.value, nameB.value] : [nameB.value, nameA.value]
    return t('relation.ancestor', { x, y, n: t('plural.generations', r.distance) })
  }
  return ''
})

/**
 * A line from the (common) ancestor down to A or B passes through a daughter
 * (Kazakh «жиен»): neither a term nor the жеті ата line applies. The end
 * persons themselves may be daughters.
 */
const throughDaughter = computed(() => {
  const r = relation.value
  if (r?.kind !== 'ancestor' && r?.kind !== 'common') return false
  // People strictly between the (common) ancestor and each end person.
  const between = (side) =>
    (r.kind === 'ancestor' ? r.rows.slice(1) : r.rows)
      .map((row) => row[side])
      .filter(Boolean)
      .slice(0, -1)
  return [...between('a'), ...between('b')].some((p) => !isWife(p) && genderOf(p) === 'f')
})

/**
 * Kinship term for the pair (брат, дядя, отец…), or null: then the old
 * headline stays. None when either side is a wife (her husband stands in
 * for her, the spouse / «мать ветки» lines say who she is), none for a
 * female ancestor (the table only has male ancestors: отец, дед, прадед),
 * and none when a line passes through a daughter between the ancestor and
 * the person (Kazakh «жиен»: the table has no such terms).
 */
const kinResult = computed(() => {
  const r = relation.value
  if (r?.kind !== 'ancestor' && r?.kind !== 'common') return null
  if (r.aIsWife || r.bIsWife) return null
  const pa = personById.value.get(computedIds.a)
  const pb = personById.value.get(computedIds.b)
  if (!pa || !pb) return null
  if (r.kind === 'ancestor' && genderOf(r.ancestor === 'a' ? pa : pb) === 'f') return null
  if (throughDaughter.value) return null
  return kinship({
    kind: r.kind,
    distance: r.distance,
    ancestor: r.ancestor,
    downA: r.downA,
    downB: r.downB,
    genderA: genderOf(pa),
    genderB: genderOf(pb),
    sameMother: r.sameMother,
  })
})
/** The term headline's parts: `kin.both` / `kin.pair` with the names as bold slots. */
// Same phrase as kinshipText() in utils/kinship.js: keep the two in sync.
const kin = computed(() => {
  const k = kinResult.value
  if (!k) return null
  const params = kinTermParams(t, k)
  const term = (key) => t(`kin.${key}`, params)
  return k.shape === 'both'
    ? { keypath: 'kin.both', term: term(k.key) }
    : { keypath: 'kin.pair', termA: term(k.keyA), termB: term(k.keyB) }
})
/**
 * «В пределах жеті ата» / «За пределами» for every common-ancestor relation
 * without a wife on either side or a daughter's line, with or without a
 * term: distant pairs usually have none, and this is still the most useful
 * fact about them.
 */
const jeti = computed(() => {
  const r = relation.value
  if (r?.kind !== 'common' || r.aIsWife || r.bIsWife || throughDaughter.value) return null
  return jetiAta(r)
})

const summary = computed(() => {
  const r = relation.value
  if (r?.kind !== 'common') return ''
  const params = {
    lca: r.lca.name,
    a: nameA.value,
    b: nameB.value,
    downA: t('plural.generations', r.downA),
    downB: t('plural.generations', r.downB),
  }
  if (!showGen.value) return t('relation.summaryNoGen', params)
  // Its own key: mid-sentence, English needs «generation 8», not the label «Generation 8».
  return t('relation.summary', { ...params, gen: t('relation.summaryGen', { n: r.lcaGen }) })
})

/** Phone summary parts (board RelationPhone: «…, 8 колено. Ниже на 5 и 6 колен.»); null when not shown. */
const shortSummary = computed(() => {
  const r = relation.value
  if (r?.kind !== 'common' || !showGen.value) return null
  return {
    gen: t('relation.summaryGen', { n: r.lcaGen }),
    downA: String(r.downA),
    downB: t('plural.generations', r.downB),
  }
})

// ─── Share ───────────────────────────────────────────────────────────────────
const phoneQuery = typeof window === 'undefined' ? null : (window.matchMedia?.(PHONE_QUERY) ?? null)
const isPhone = ref(Boolean(phoneQuery?.matches))
function onPhoneQueryChange(e) {
  isPhone.value = e.matches
}

const toast = ref('')
let toastTimer = null
function showToast(text) {
  clearTimeout(toastTimer)
  toast.value = text
  toastTimer = setTimeout(() => {
    toast.value = ''
  }, TOAST_MS)
}

async function onShare() {
  const { a, b } = computedIds
  if (a == null || b == null) return
  // Phones get the system share sheet; desktops copy. 'shared'/'cancelled' need no toast.
  const result = await shareLink(`${window.location.origin}/relation?a=${a}&b=${b}`, t('relation.title'), undefined, {
    preferShare: isPhone.value,
  })
  if (result === 'copied') showToast(t('tree.shareCopied'))
  else if (result === 'failed') showToast(t('tree.shareFailed'))
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────
// The signed-in user changed (tree store reset): names and lines were loaded
// for the previous one. Forget them and resolve the query again.
watch(
  () => treeStore.epoch,
  () => {
    if (route.name !== ROUTE_NAME) return
    known.clear()
    const a = queryId(route.query.a)
    const b = queryId(route.query.b)
    for (const [key, id] of [['a', a], ['b', b]]) if (id != null) resolveSlot(key, id)
    if (a != null && b != null) compute(a, b)
    else clearResult()
  },
)

// The query is the state; ignore query changes while the page is leaving.
watch(
  () => [queryId(route.query.a), queryId(route.query.b)],
  ([a, b]) => {
    if (route.name !== ROUTE_NAME) return
    if (a !== slots.a.id) resolveSlot('a', a)
    if (b !== slots.b.id) resolveSlot('b', b)
    if (a == null || b == null) clearResult()
    else if (a !== computedIds.a || b !== computedIds.b) compute(a, b)
  },
  { immediate: true },
)

onMounted(() => {
  phoneQuery?.addEventListener?.('change', onPhoneQueryChange)
})

onBeforeUnmount(() => {
  computeSeq++
  slots.a.seq++
  slots.b.seq++
  phoneQuery?.removeEventListener?.('change', onPhoneQueryChange)
  clearTimeout(toastTimer)
})
</script>

<style scoped>
.relation {
  max-width: 960px;
  margin: 0 auto;
  padding: 24px 16px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.relation > .card {
  margin-bottom: 0;
}

.relation__title {
  font-size: 30px;
}

/* ── picker ───────────────────────────────────────────────────────────── */
.relation__picker {
  position: relative;
  z-index: 10; /* the search results list overlaps the result card */
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  grid-template-areas: 'a swap b';
  align-items: start;
  gap: 8px 12px;
  overflow: visible;
}
.relation__field--a { grid-area: a; }
.relation__field--b { grid-area: b; }
.relation__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.relation__label {
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-2);
}
.relation__swap {
  grid-area: swap;
  /* level with the inputs: label line (20px) + gap (6px) */
  margin-top: 26px;
  width: 44px;
  padding: 0;
  color: var(--text-2);
}
.relation__swap:hover:not(:disabled) {
  color: var(--text);
}

.relation__field-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 14px;
  color: var(--danger);
}

/* ── result ───────────────────────────────────────────────────────────── */
.relation__result {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.relation__headline {
  font-size: 22px;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.relation__headline--kin {
  font-weight: 500;
}
.relation__headline--kin strong {
  font-weight: 700;
}
.relation__spouses,
.relation__via-mother {
  font-size: 14px;
  color: var(--text-2);
  margin-top: -6px;
}
.relation__jeti {
  font-size: 14px;
  font-weight: 600;
  color: var(--accent);
}
.relation__summary {
  font-size: 15px;
  line-height: 1.6;
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.relation__lca-pill {
  /* an <a> is inline: make it a block so the ellipsis works wherever it sits */
  display: block;
  width: fit-content;
  margin-inline: auto;
  align-self: center;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 8px 18px;
  border: 2px solid var(--accent);
  border-radius: 18px;
  color: var(--accent);
  font-size: 14px;
  font-weight: 700;
}
.relation__message {
  font-size: 17px;
  font-weight: 500;
  color: var(--text);
}
.relation__table-wrap {
  margin-top: 4px;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--bg);
}

.relation__status {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 15px;
  color: var(--text-2);
}
.relation__spinner {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 3px solid var(--line);
  border-top-color: var(--accent);
  animation: relation-spin 0.9s linear infinite;
}
@keyframes relation-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .relation__spinner { animation-duration: 3s; }
}

.relation__error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 15px;
  color: var(--danger);
}
.relation__retry {
  padding: 2px 8px;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--accent);
  font: 500 14px var(--font);
  cursor: pointer;
}
.relation__retry:hover {
  background: var(--bg-2);
  color: var(--accent-hover);
}

.relation__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

/* ── share toast ──────────────────────────────────────────────────────── */
.relation__toast-region {
  position: fixed;
  left: 50%;
  bottom: 24px;
  z-index: 40;
  transform: translateX(-50%);
  pointer-events: none;
}
.relation__toast {
  padding: 10px 16px;
  background: var(--text);
  color: var(--bg);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-2);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
}

/* ── phone: fields stacked, swap between them ─────────────────────────── */
@media (max-width: 768px) {
  .relation { gap: 14px; padding: 14px 16px; }
  .relation__title { font-size: 24px; }
  .relation__picker {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'a'
      'swap'
      'b';
    gap: 4px;
  }
  .relation__swap {
    margin-top: 0;
    justify-self: center;
  }
  .relation__swap svg { transform: rotate(90deg); }
  .relation__headline { font-size: 19px; }
  .relation__actions .btn { flex: 1 1 auto; }
}
</style>
