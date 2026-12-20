<template>
  <Teleport to="body">
    <Transition name="search">
      <div v-if="ui.searchOpen" class="search-root">
        <div class="scrim" @click="close"></div>
        <section
          ref="panel"
          class="search-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="search-title"
          @click="onLink"
        >
          <div class="head">
            <h2 id="search-title" class="title">{{ t('search.title') }}</h2>
            <button class="close" type="button" :aria-label="t('search.close')" @click="close">×</button>
          </div>

          <div class="fields">
            <label class="fld">
              <span class="label">{{ t('search.zhuz') }}</span>
              <span class="select-wrap">
                <select class="input" :value="store.zhuzId ?? ''" @change="onZhuz">
                  <option value="">{{ t('search.anyZhuz') }}</option>
                  <option v-for="z in store.zhuzList" :key="z.id" :value="z.id">{{ displayName(z) }}</option>
                </select>
                <svg class="caret" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="M0 0h10L5 6z" fill="currentColor" /></svg>
              </span>
            </label>
            <label class="fld">
              <span class="label">{{ t('search.ru') }}</span>
              <span class="select-wrap">
                <select class="input" :value="store.ruId ?? ''" :disabled="!store.zhuzId" @change="onRu">
                  <option value="">{{ t('search.anyRu') }}</option>
                  <option v-for="r in store.ruList" :key="r.id" :value="r.id">{{ displayName(r) }}</option>
                </select>
                <svg class="caret" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="M0 0h10L5 6z" fill="currentColor" /></svg>
              </span>
            </label>
            <label class="fld">
              <span class="label">{{ t('search.name') }}</span>
              <input
                ref="input"
                v-model="store.query"
                class="input name-input"
                type="text"
                enterkeyhint="search"
                autocomplete="off"
                role="combobox"
                aria-autocomplete="list"
                :aria-expanded="String(hasList)"
                :aria-controls="hasList ? 'search-results' : undefined"
                :aria-activedescendant="activeId"
                @input="schedule"
                @keydown="onKeys"
              />
            </label>
            <label class="fld">
              <span class="label">{{ t('search.fatherName') }}</span>
              <input
                v-model="store.father"
                class="input father-input"
                type="text"
                enterkeyhint="search"
                autocomplete="off"
                :placeholder="t('search.fatherHint')"
                role="combobox"
                aria-autocomplete="list"
                :aria-expanded="String(hasList)"
                :aria-controls="hasList ? 'search-results' : undefined"
                :aria-activedescendant="activeId"
                @input="schedule"
                @keydown="onKeys"
              />
            </label>
          </div>

          <div v-if="shown && results.length" class="summary">
            <span class="found">{{ store.truncated ? t('search.foundMore', { n: results.length }) : t('search.found', { n: results.length }) }}</span>
            <span v-if="tally.length" class="tally">
              {{ t('search.fatherTally') }}
              <template v-for="(f, i) in tally" :key="f.name">
                <span v-if="i" class="sep" aria-hidden="true"> · </span>
                <button
                  type="button"
                  :class="['tally-name', { 'is-multi': f.count > 1 }]"
                  @click="pickFather(f.name)"
                >{{ f.name }}<template v-if="f.count > 1"> ×{{ f.count }}</template></button>
              </template>
              <span v-if="store.truncated" class="sep" aria-hidden="true"> …</span>
            </span>
          </div>

          <ul
            v-if="hasList"
            id="search-results"
            :class="['results', { 'is-stale': stale }]"
            :aria-busy="stale ? 'true' : undefined"
            role="listbox"
            :aria-label="t('search.results')"
          >
            <li
              v-for="(p, i) in results"
              :id="optionId(p)"
              :key="p.id"
              class="result"
              role="option"
              :aria-selected="String(i === active)"
              @click="!stale && select(p)"
              @mousemove="active = i"
            >
              <SearchResultCard :person="p" :duplicate="duplicates.has(p.id)" :active="navigated && i === active" />
            </li>
          </ul>
          <p v-else-if="store.error && store.params" class="empty" role="alert">{{ t('search.failed') }}</p>
          <NothingFound v-else-if="shown" @reset="resetFilters" />
          <BranchPicker v-else-if="!store.params" @zhuz="(id) => store.selectZhuz(id)" @reload="reloadZhuz" />

          <p v-if="hasList" class="hint">{{ t('search.clickHint') }}</p>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '../../stores/ui'
import { useSearchStore } from '../../stores/search'
import { displayName } from '../../utils/lineage'
import { duplicateIds, fatherTally } from '../../utils/searchResults'
import { useModalKeys } from '../../composables/useModalKeys'
import SearchResultCard from '../search/SearchResultCard.vue'
import BranchPicker from '../search/BranchPicker.vue'
import NothingFound from '../search/NothingFound.vue'

/**
 * The search window (board TumSearch): zhuz / ru filters, name and father's
 * name, the father tally (click a father to narrow), result cards with the
 * line of ancestors, ↑/↓/Enter. Typing is debounced; filters search at once.
 */
const ui = useUiStore()
const store = useSearchStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const panel = ref(null)
const input = ref(null)
const active = ref(0)
/** The ring on the selected card shows only once ↑/↓ were used (the board has none). */
const navigated = ref(false)
let timer = null
/** The running search for the current fields, if any. */
let inflight = null

/** Results are shown while they exist and there is something to search. */
const shown = computed(() => !!store.resultsFor && !!store.params)
const results = computed(() => (shown.value ? store.results : []))
/** The list answers earlier text: dimmed and inert until the current answer arrives. */
const stale = computed(() => shown.value && store.resultsFor !== store.paramsKey)
const hasList = computed(() => results.value.length > 0)
const tally = computed(() => fatherTally(results.value))
const duplicates = computed(() => duplicateIds(results.value))
const optionId = (p) => 'search-opt-' + p.id
const activeId = computed(() => {
  if (stale.value) return undefined
  const p = results.value[active.value]
  return p ? optionId(p) : undefined
})

watch(() => store.results, () => { active.value = 0; navigated.value = false }, { flush: 'sync' })

function close() { ui.closeSearch() }

function run() {
  const p = store.search()
  inflight = p
  p.finally(() => { if (inflight === p) inflight = null })
  return p
}

function cancelTimer() {
  clearTimeout(timer)
  timer = null
}

/** Typing: search 250ms after the last key; nothing is sent for too-short terms. */
function schedule() {
  cancelTimer()
  inflight = null
  if (!store.params) {
    store.search() // drops results and any answer still on its way
    return
  }
  timer = setTimeout(() => {
    timer = null
    run()
  }, 250)
}

/** Filters and the tally search at once. */
function runNow() {
  cancelTimer()
  if (store.params) run()
}

function onZhuz(e) {
  store.selectZhuz(e.target.value ? Number(e.target.value) : null)
  runNow()
}
function onRu(e) {
  store.selectRu(e.target.value ? Number(e.target.value) : null)
  runNow()
}
function resetFilters() {
  store.selectZhuz(null)
  runNow()
  input.value?.focus()
}
function reloadZhuz() {
  store.loadZhuz()
  input.value?.focus()
}
/**
 * A link the router took (so not ctrl/cmd-click) closes the window, also when
 * it leads to the page already open and the route does not change.
 */
function onLink(e) {
  if (e.defaultPrevented && e.target.closest('a')) close()
}
function pickFather(name) {
  store.setFather(name)
  runNow()
}

function select(p) {
  router.push('/tree/' + p.id)
  close()
}

function move(step) {
  const n = results.value.length
  if (!n) return
  navigated.value = true
  active.value = Math.min(n - 1, Math.max(0, active.value + step)) // stops at the ends
  nextTick(() => {
    const el = activeId.value && document.getElementById(activeId.value)
    el?.scrollIntoView?.({ block: 'nearest' })
  })
}

// Enter: with the debounce still pending, search now; then pick the
// selected result of the current fields only (never of the previous ones).
async function pickActive() {
  if (!store.params) return
  const key = store.paramsKey
  if (timer) {
    cancelTimer()
    run()
  }
  if (inflight) await inflight
  if (!ui.searchOpen || store.paramsKey !== key) return
  if (store.resultsFor !== key || !results.value.length) return
  select(results.value[active.value] || results.value[0])
}

function onKeys(e) {
  if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
  else if (e.key === 'Enter') { e.preventDefault(); pickActive() }
}

// Esc and the focus trap, wherever focus is while the window is open.
useModalKeys(panel, () => ui.searchOpen, close)

let opener = null
watch(() => ui.searchOpen, async (open) => {
  if (open) {
    opener = document.activeElement
    store.loadZhuz()
    await nextTick()
    input.value?.focus()
  } else {
    cancelTimer()
    inflight = null
    store.clear()
    active.value = 0
    navigated.value = false
    const el = opener
    opener = null
    if (el && el.isConnected) el.focus()
  }
})

watch(() => route.fullPath, close)
onBeforeUnmount(cancelTimer)
</script>

<style scoped>
.search-root { position: fixed; inset: 0; z-index: 300; }
/* Board: the header stays undimmed; a click there still closes the window. */
.scrim {
  position: absolute; inset: 0;
  background: linear-gradient(to bottom, transparent var(--header-h), var(--scrim) var(--header-h));
}
.search-panel {
  position: relative;
  box-sizing: border-box;
  width: min(820px, calc(100vw - 32px));
  max-height: calc(100dvh - 92px - 24px);
  margin: 92px auto 0;
  padding: 28px;
  display: flex; flex-direction: column; gap: 18px;
  overflow-y: auto;
  background: var(--bg); color: var(--text);
  border-radius: 18px;
  box-shadow: var(--shadow-modal);
  font-family: var(--font);
}

.head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.title { margin: 0; font-size: 24px; font-weight: 700; }
.close {
  flex-shrink: 0;
  width: 40px; height: 40px;
  border-radius: 10px; border: 1px solid var(--field-border);
  background: var(--bg); color: var(--text);
  font: inherit; font-size: 18px; line-height: 1; cursor: pointer;
}
.close:hover { background: var(--bg-2); }

.fields { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.fld { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.label { font-size: 12px; color: var(--text-2); }
.input {
  width: 100%; height: 42px; box-sizing: border-box;
  padding: 0 12px;
  border-radius: 10px; border: 1px solid var(--field-border);
  background: var(--bg); color: var(--text);
  font: inherit; font-size: 14px;
}
.input::placeholder { color: var(--text-3); }
.input:focus { outline: none; border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.input:disabled { color: var(--text-3); background: var(--bg-2); cursor: not-allowed; }
.select-wrap { position: relative; display: block; }
select.input { appearance: none; -webkit-appearance: none; padding-right: 32px; text-overflow: ellipsis; cursor: pointer; }
.caret {
  position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
  color: var(--text-3); pointer-events: none;
}

.summary {
  display: flex; align-items: baseline; justify-content: space-between;
  flex-wrap: wrap; gap: 4px 16px;
  font-size: 13px; color: var(--text-2);
}
.tally-name {
  padding: 0; border: none; background: none;
  font: inherit; color: inherit; cursor: pointer;
}
.tally-name.is-multi { font-weight: 700; color: var(--text); }
.tally-name:hover { color: var(--accent); text-decoration: underline; }

.results {
  list-style: none; margin: 0; padding: 0;
  display: flex; flex-direction: column; gap: 8px;
  min-height: 0; overflow-y: auto;
}
.results.is-stale { opacity: 0.5; }
.results.is-stale .result { cursor: default; pointer-events: none; }
.empty { margin: 0; color: var(--text-2); font-size: 14px; }
.hint { margin: 0; font-size: 13px; color: var(--text-2); }

/* too low for a list of its own: the whole window scrolls */
@media (max-height: 600px) {
  .search-panel { max-height: calc(100dvh - 24px); margin-top: 12px; }
  .results { flex-shrink: 0; overflow: visible; }
}

@media (max-width: 640px) {
  .search-panel {
    width: 100%; height: 100%; max-height: none;
    margin: 0; padding: 16px;
    border-radius: 0; box-shadow: none;
    gap: 14px;
  }
  .title { font-size: 20px; }
  .fields { grid-template-columns: minmax(0, 1fr); }
  .input { font-size: 16px; } /* no iOS zoom on focus */
}

.search-enter-active, .search-leave-active { transition: opacity 0.15s ease; }
.search-enter-from, .search-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .search-enter-active, .search-leave-active { transition: none; }
}
</style>
