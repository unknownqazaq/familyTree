import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import api from '../api'
import { useAuthStore } from './auth'

export const useSearchStore = defineStore('search', () => {
  const results = ref([])
  const query   = ref('')
  const loading = ref(false)
  const error   = ref(null)
  // Bumped by every search and by reset(): a response for an older search,
  // or for the previous user, is dropped.
  let seq = 0

  async function search(q) {
    const mine = ++seq
    if (!q || q.length < 2) {
      results.value = []
      loading.value = false
      return
    }

    query.value   = q
    loading.value = true
    error.value   = null

    try {
      const { data } = await api.get('/persons/search', { params: { q } })
      if (mine !== seq) return
      results.value = Array.isArray(data) ? data : []
    } catch (e) {
      if (mine !== seq) return
      error.value   = e.response?.data?.error || 'Search failed'
      results.value = []
    } finally {
      if (mine === seq) loading.value = false
    }
  }

  function reset() {
    seq++
    results.value = []
    query.value   = ''
    error.value   = null
    loading.value = false
  }

  // Results depend on what the signed-in user may see: drop them when the
  // user changes (login, logout, account deletion), like the tree store.
  const auth = useAuthStore()
  watch(() => auth.token, reset, { flush: 'sync' })

  return { results, query, loading, error, search, reset }
})
