<template>
  <Teleport to="body">
    <Transition name="search">
      <div v-if="ui.searchOpen" class="search-root" @keydown.esc.stop="close">
        <div class="scrim" @click="close"></div>
        <div
          ref="panel"
          class="search-panel"
          role="dialog"
          aria-modal="true"
          :aria-label="t('nav.search')"
          @keydown.tab="trapFocus"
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
              <button class="result" type="button" @click="select(p)">{{ p.name }}</button>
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

const ui = useUiStore()
const treeStore = useTreeStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const panel = ref(null)
const input = ref(null)
const query = ref('')
const searched = ref(false)
let timer = null
let seq = 0

const results = computed(() => (searched.value ? treeStore.searchResults : []))

function close() { ui.closeSearch() }

function onInput() {
  clearTimeout(timer)
  const q = query.value.trim()
  const mine = ++seq
  if (q.length < 2) { searched.value = false; return }
  timer = setTimeout(async () => {
    await treeStore.searchPersons(q)
    if (mine === seq && ui.searchOpen) searched.value = true
  }, 250)
}

function select(p) {
  router.push('/tree/' + p.id)
  close()
}
function pickFirst() {
  if (results.value.length) select(results.value[0])
}

function trapFocus(e) {
  const els = [...panel.value.querySelectorAll('input, button')]
  if (!els.length) return
  const first = els[0]
  const last = els[els.length - 1]
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
}

let opener = null
watch(() => ui.searchOpen, async (open) => {
  if (open) {
    opener = document.activeElement
    await nextTick()
    input.value?.focus()
  } else {
    clearTimeout(timer)
    seq++
    query.value = ''
    searched.value = false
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
