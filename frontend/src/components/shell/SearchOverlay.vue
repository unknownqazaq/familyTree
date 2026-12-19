<template>
  <Teleport to="body">
    <Transition name="search">
      <div v-if="ui.searchOpen" class="search-root">
        <div class="scrim" @click="close"></div>
        <div
          ref="panel"
          class="search-panel"
          role="dialog"
          aria-modal="true"
          :aria-label="t('nav.search')"
        >
          <input
            ref="input"
            v-model="query"
            class="field search-input"
            type="search"
            autocomplete="off"
            :placeholder="t('search.overlayPlaceholder')"
            :aria-label="t('nav.search')"
            @input="onInput"
            @keydown.enter="pickFirst"
          />
          <ul v-if="results.length" class="results">
            <li v-for="p in results" :key="p.id">
              <button class="result" type="button" @click="select(p)">{{ displayName(p) }}</button>
            </li>
          </ul>
          <p v-else-if="searched" class="empty" role="status">{{ t('search.noResults') }}</p>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '../../stores/ui'
import { useTreeStore } from '../../stores/tree'
import { displayName } from '../../utils/lineage'
import { useModalKeys } from '../../composables/useModalKeys'

const ui = useUiStore()
const treeStore = useTreeStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const panel = ref(null)
const input = ref(null)
const query = ref('')
const searched = ref(false)
/** The query whose results are in the store (Enter picks only from these). */
const searchedFor = ref('')
let timer = null
let seq = 0
/** The running search for the current text, if any. */
let inflight = null

const results = computed(() => (searched.value ? treeStore.searchResults : []))

function close() { ui.closeSearch() }

function run(q, mine) {
  inflight = treeStore.searchPersons(q).then(() => {
    if (mine === seq && ui.searchOpen) {
      searched.value = true
      searchedFor.value = q
    }
  })
  return inflight
}

function onInput() {
  clearTimeout(timer)
  timer = null
  inflight = null
  const q = query.value.trim()
  const mine = ++seq
  if (q.length < 2) { searched.value = false; return }
  timer = setTimeout(() => {
    timer = null
    run(q, mine)
  }, 250)
}

function select(p) {
  router.push('/tree/' + p.id)
  close()
}
// Enter: with the debounce still pending, search now; then pick the first
// result of the current text only (never of the previous query).
async function pickFirst() {
  const q = query.value.trim()
  if (q.length < 2) return
  const mine = seq
  if (timer) {
    clearTimeout(timer)
    timer = null
    run(q, mine)
  }
  if (inflight) await inflight
  if (mine !== seq || !ui.searchOpen) return
  if (searchedFor.value === q && results.value.length) select(results.value[0])
}

// Esc and the focus trap, wherever focus is while the overlay is open.
useModalKeys(panel, () => ui.searchOpen, close)

let opener = null
watch(() => ui.searchOpen, async (open) => {
  if (open) {
    opener = document.activeElement
    await nextTick()
    input.value?.focus()
  } else {
    clearTimeout(timer)
    timer = null
    inflight = null
    seq++
    query.value = ''
    searched.value = false
    searchedFor.value = ''
    const el = opener
    opener = null
    if (el && el.isConnected) el.focus()
  }
})

watch(() => route.fullPath, close)
onBeforeUnmount(() => clearTimeout(timer))
</script>

<style scoped>
.search-root { position: fixed; inset: 0; z-index: 300; }
.scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.45); }
.search-panel {
  position: relative;
  width: min(560px, calc(100vw - 32px));
  margin: 12vh auto 0;
  padding: 12px;
  background: var(--bg); color: var(--text);
  border: 1px solid var(--line); border-radius: var(--radius-card);
  box-shadow: var(--shadow-2);
}
.search-input { width: 100%; }
.results { list-style: none; margin: 8px 0 0; padding: 0; max-height: 50vh; overflow-y: auto; }
.result {
  width: 100%; text-align: left; padding: 10px 12px;
  background: transparent; border: none; border-radius: var(--radius-field);
  color: var(--text); font: 500 15px var(--font); cursor: pointer;
}
.result:hover, .result:focus-visible { background: var(--bg-2); }
.empty { margin: 12px 4px 4px; color: var(--text-2); font-size: 14px; }

.search-enter-active, .search-leave-active { transition: opacity 0.15s ease; }
.search-enter-from, .search-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .search-enter-active, .search-leave-active { transition: none; }
}
</style>
