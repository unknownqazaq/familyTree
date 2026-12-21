<template>
  <div class="search-view">
    <div class="search-bar-wrap">
      <div class="search-input-pill">
        <svg class="search-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
        </svg>
        <input
          v-model="searchQuery"
          type="text"
          :placeholder="t('search.personsPlaceholder')"
          class="search-input"
          @keydown.enter="handleSearch"
        />
        <button v-if="searchQuery" class="clear-btn" @click="clearSearch">&#10005;</button>
      </div>
    </div>

    <p v-if="tooShort" class="too-short" role="status">{{ t('search.tooShort') }}</p>

    <div v-else-if="searchStore.query" class="results-header">
      <h3 class="results-title">{{ t('search.resultsFor') }} "{{ searchStore.query }}"</h3>
      <span class="results-count">&middot; {{ t('search.recordsFound', searchStore.results.length) }}</span>
    </div>

    <template v-if="!tooShort">
      <div v-if="searchStore.loading" class="loading-state">
        <div class="spinner"></div>
        <span>{{ t('common.loading') }}</span>
      </div>

      <div v-else-if="searchStore.results.length > 0" class="results-list">
        <router-link
          v-for="person in searchStore.results"
          :key="person.id"
          :to="`/person/${person.id}`"
          class="result-link"
        >
          <SearchResultCard :person="person" :duplicate="duplicates.has(person.id)" />
        </router-link>
      </div>

      <EmptyState
        v-else-if="searchStore.query && !searchStore.loading"
        :query="searchStore.query"
      />
    </template>
  </div>
</template>

<script setup>
import { computed, ref, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useSearchStore } from '../stores/search'
import SearchResultCard from '../components/search/SearchResultCard.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import { duplicateIds } from '../utils/searchResults'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const searchStore = useSearchStore()

const searchQuery = ref(route.query.q || '')
const duplicates = computed(() => duplicateIds(searchStore.results))
/** The server answers a 1-letter name with 400: say so instead of «nothing found». */
const tooShort = computed(() => {
  const q = (searchStore.query || '').trim()
  return q.length > 0 && [...q].length < 2
})

function handleSearch() {
  if (!searchQuery.value.trim()) return
  router.push({ name: 'search', query: { q: searchQuery.value } })
}

function clearSearch() {
  searchQuery.value = ''
  searchStore.reset()
}

function doSearch() {
  if (!searchQuery.value.trim()) return
  // name only: drop filters the search window may have left
  searchStore.clear()
  searchStore.search(searchQuery.value)
}

watch(() => route.query.q, (q) => {
  if (q) {
    searchQuery.value = q
    doSearch()
  }
})

onMounted(() => {
  if (searchQuery.value) doSearch()
})
</script>

<style scoped>
.search-view {
  max-width: 860px;
  margin: 0 auto;
  padding: 24px 0;
}

.search-bar-wrap { margin-bottom: 24px; }

.search-input-pill {
  display: flex;
  align-items: center;
  gap: 12px;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 0 16px;
  height: 48px;
  box-shadow: var(--shadow-1);
}

.search-icon { color: var(--text-3); flex-shrink: 0; }

.search-input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 15px;
  color: var(--text);
  background: transparent;
}
.search-input::placeholder { color: var(--text-3); }

.clear-btn {
  background: none;
  border: none;
  color: var(--text-3);
  cursor: pointer;
  font-size: 14px;
  padding: 4px;
}

.results-header {
  margin-bottom: 16px;
}
.results-title { display: inline; margin-right: 8px; }
.results-count { white-space: nowrap; }
.too-short { margin: 0; padding: 24px 0; text-align: center; color: var(--text-2); font-size: 15px; }
.results-title { font-size: 18px; font-weight: 600; color: var(--text); }
.results-count { font-size: 14px; color: var(--text-2); }

.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: 48px;
  color: var(--text-2);
}

.spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--bg-2);
  border-top-color: var(--accent-hover);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin { to { transform: rotate(360deg); } }

.results-list { display: flex; flex-direction: column; gap: 8px; }
.result-link { text-decoration: none; color: inherit; }
</style>
