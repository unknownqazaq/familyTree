<template>
  <div class="search-bar">
    <input v-model="query" type="text" :placeholder="placeholderText" :aria-label="placeholderText" autocomplete="off" @input="onSearch" />
    <div v-if="results.length > 0" class="search-results">
      <div
        v-for="person in results"
        :key="person.id"
        class="search-item"
        @click="selectPerson(person)"
      >
        {{ person.name }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTreeStore } from '../stores/tree'

const props = defineProps({
  placeholder: { type: String, default: '' },
  modelValue: { type: String, default: undefined },
})

const emit = defineEmits(['select', 'update:modelValue'])

const treeStore = useTreeStore()
const { t } = useI18n()
const query = ref(props.modelValue ?? '')
const results = ref([])

watch(
  () => props.modelValue,
  (v) => {
    if (v !== undefined && v !== query.value) query.value = v
  },
)

const placeholderText = computed(() => props.placeholder || t('search.personsPlaceholder'))

let debounceTimer = null

function onSearch() {
  emit('update:modelValue', query.value)
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(async () => {
    if (query.value.length >= 2) {
      const found = await treeStore.searchPersons(query.value)
      if (found) results.value = found
    } else {
      results.value = []
    }
  }, 300)
}

function selectPerson(person) {
  emit('select', person)
  query.value = person.name
  emit('update:modelValue', person.name)
  results.value = []
}
</script>

<style scoped>
.search-bar {
  position: relative;
  width: 100%;
  max-width: 100%;
}

.search-results {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  background: var(--bg);
  border: 1px solid var(--line);
  border-top: none;
  border-radius: 0 0 4px 4px;
  max-height: 200px;
  overflow-y: auto;
  z-index: 100;
  box-shadow: var(--shadow-1);
}

.search-item {
  padding: 10px 12px;
  cursor: pointer;
  font-size: 14px;
}

.search-item:hover {
  background-color: var(--bg-2);
}
</style>
