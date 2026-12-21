<template>
  <div class="person-picker">
    <input
      ref="inputEl"
      v-model="query"
      type="text"
      role="combobox"
      autocomplete="off"
      aria-autocomplete="list"
      :placeholder="placeholderText"
      :disabled="disabled"
      :aria-label="label || placeholderText"
      :aria-expanded="String(open)"
      :aria-controls="open ? listId : undefined"
      :aria-activedescendant="open && active >= 0 ? optionId(results[active]) : undefined"
      @input="onInput"
      @focus="dismissed = false"
      @blur="dismissed = true"
      @keydown="onKeydown"
    />
    <ul v-if="open" :id="listId" class="picker-list" role="listbox" :aria-label="t('search.results')" @mousedown.prevent>
      <li
        v-for="(p, i) in results"
        :id="optionId(p)"
        :key="p.id"
        role="option"
        :aria-selected="String(i === active)"
        @click="select(p)"
        @mousemove="active = i"
      >
        <SearchResultCard :person="p" :active="i === active" compact />
      </li>
      <li v-if="truncated" class="picker-more" aria-hidden="true">…</li>
    </ul>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import api from '../../api'
import SearchResultCard from './SearchResultCard.vue'

/**
 * Person picker with father, generation and ancestor line per option, so
 * namesakes can be told apart (drop-in for the old name-only SearchBar).
 * Keeps its own state: it never shares the search overlay's store.
 */
const props = defineProps({
  placeholder: { type: String, default: '' },
  modelValue: { type: String, default: undefined },
  /** Accessible name of the input; defaults to the placeholder. */
  label: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['select', 'update:modelValue'])

const DEBOUNCE_MS = 250
const MIN_CHARS = 2
const listId = `person-picker-${Math.random().toString(36).slice(2, 9)}`

const { t } = useI18n()
const query = ref(props.modelValue ?? '')
const results = ref([])
const truncated = ref(false)
const active = ref(-1)
const dismissed = ref(false)

const placeholderText = computed(() => props.placeholder || t('search.personsPlaceholder'))
const open = computed(() => results.value.length > 0 && !dismissed.value)
const optionId = (p) => `${listId}-opt-${p.id}`

let timer = null
// Bumped whenever the list must close: an answer for an older search is dropped.
let seq = 0

function closeResults() {
  clearTimeout(timer)
  seq++
  results.value = []
  truncated.value = false
  active.value = -1
}

watch(
  () => props.modelValue,
  (v) => {
    if (v !== undefined && v !== query.value) {
      query.value = v
      closeResults()
    }
  },
)

async function run(text) {
  const mine = ++seq
  try {
    const { data, headers } = await api.get('/persons/search', { params: { q: text } })
    if (mine !== seq) return
    results.value = Array.isArray(data) ? data : []
    truncated.value = headers?.['x-search-truncated'] === 'true'
  } catch {
    if (mine !== seq) return
    results.value = []
    truncated.value = false
  }
  active.value = -1
}

function onInput() {
  emit('update:modelValue', query.value)
  dismissed.value = false
  closeResults()
  const text = query.value.trim()
  if ([...text].length < MIN_CHARS) return
  timer = setTimeout(() => run(text), DEBOUNCE_MS)
}

function select(person) {
  closeResults()
  emit('select', person)
  const text = person.name
  query.value = text
  emit('update:modelValue', text)
}

function onKeydown(e) {
  if (e.key === 'Escape') {
    if (open.value) { dismissed.value = true; active.value = -1; e.preventDefault() }
    return
  }
  if (!open.value) {
    if (e.key === 'ArrowDown' && results.value.length) { dismissed.value = false; active.value = 0; e.preventDefault() }
    return
  }
  const n = results.value.length
  if (e.key === 'ArrowDown') { active.value = (active.value + 1) % n; e.preventDefault() }
  else if (e.key === 'ArrowUp') { active.value = active.value <= 0 ? n - 1 : active.value - 1; e.preventDefault() }
  else if (e.key === 'Enter' && active.value >= 0) { e.preventDefault(); select(results.value[active.value]) }
}

onBeforeUnmount(closeResults)
</script>

<style scoped>
.person-picker { position: relative; width: 100%; max-width: 100%; }
.picker-list {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  z-index: 100;
  margin: 0;
  padding: 4px 0;
  list-style: none;
  max-height: 320px;
  overflow-y: auto;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 0 0 8px 8px;
  box-shadow: var(--shadow-1);
}
.picker-list li { cursor: pointer; min-width: 0; }
.picker-more { padding: 2px 12px 6px; color: var(--text-3); font-size: 12px; cursor: default !important; }
</style>
