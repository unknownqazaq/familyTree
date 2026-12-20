import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '../api'
import { useAuthStore } from './auth'

/** The server rejects a name or father shorter than this (in characters). */
const MIN_TERM = 2

/** Trimmed term, or '' when it is too short to send. */
function term(s) {
  const v = (s || '').trim()
  return [...v].length >= MIN_TERM ? v : ''
}

const notWife = (p) => p?.kind !== 'wife'

export const useSearchStore = defineStore('search', () => {
  const query   = ref('')
  const father  = ref('')
  const zhuzId  = ref(null)
  const ruId    = ref(null)
  const results = ref([])
  /** The server cut the list at its limit (X-Search-Truncated). */
  const truncated = ref(false)
  const loading = ref(false)
  const error   = ref(null)
  const zhuzList = ref([])
  /** The zhuz list could not be loaded and there is no earlier one to show. */
  const zhuzFailed = ref(false)
  const ruList   = ref([])
  /** 'idle' | 'loading' | 'ok' | 'error': an empty list and a failed one differ. */
  const ruStatus = ref('idle')
  /** paramsKey of the search whose answer is in `results` ('' = none). */
  const resultsFor = ref('')
  // Bumped by every search and by reset(): a response for an older search,
  // or for the previous user, is dropped.
  let seq = 0
  // Same for the zhuz / ru lists.
  let listSeq = 0
  let ruSeq = 0

  /** Request params for the current fields, or null when nothing is to be sent. */
  const params = computed(() => {
    const p = {}
    const q = term(query.value)
    const f = term(father.value)
    if (!q && !f) return null
    if (q) p.q = q
    if (f) p.father = f
    if (zhuzId.value) p.zhuz_id = zhuzId.value
    if (ruId.value) p.ru_id = ruId.value
    return p
  })
  const paramsKey = computed(() => (params.value ? JSON.stringify(params.value) : ''))

  /**
   * Search with the current fields. A string argument sets the name first
   * (the /search page passes its query this way).
   */
  async function search(q) {
    if (typeof q === 'string') query.value = q
    const mine = ++seq
    const p = params.value
    const key = paramsKey.value
    if (!p) {
      results.value = []
      truncated.value = false
      resultsFor.value = ''
      error.value = null
      loading.value = false
      return
    }

    loading.value = true
    error.value   = null

    try {
      const { data, headers } = await api.get('/persons/search', { params: p })
      if (mine !== seq) return
      results.value = Array.isArray(data) ? data : []
      truncated.value = headers?.['x-search-truncated'] === 'true'
      resultsFor.value = key
    } catch (e) {
      if (mine !== seq) return
      error.value   = e.response?.data?.error || 'Search failed'
      results.value = []
      truncated.value = false
      resultsFor.value = ''
    } finally {
      if (mine === seq) loading.value = false
    }
  }

  /**
   * The zhuz list: children of the first root. Refreshed on every call (the
   * buttons show how many clans there are); the earlier list stays meanwhile.
   */
  async function loadZhuz() {
    const mine = ++listSeq
    zhuzFailed.value = false
    try {
      const { data: roots } = await api.get('/tree/roots')
      const root = Array.isArray(roots) ? roots[0] : null
      if (!root || mine !== listSeq) return
      const { data } = await api.get(`/persons/${root.id}/children`)
      if (mine !== listSeq) return
      zhuzList.value = (Array.isArray(data) ? data : []).filter(notWife)
    } catch {
      if (mine === listSeq) zhuzFailed.value = !zhuzList.value.length
    }
  }

  /** Choose a zhuz (null = any): clears the ru and loads the zhuz's rus. */
  async function selectZhuz(id) {
    zhuzId.value = id || null
    ruId.value = null
    ruList.value = []
    const mine = ++ruSeq
    ruStatus.value = zhuzId.value ? 'loading' : 'idle'
    if (!zhuzId.value) return
    try {
      const { data } = await api.get(`/persons/${zhuzId.value}/children`)
      if (mine !== ruSeq) return
      ruList.value = (Array.isArray(data) ? data : []).filter(notWife)
      ruStatus.value = 'ok'
    } catch {
      if (mine !== ruSeq) return
      ruList.value = []
      ruStatus.value = 'error'
    }
  }

  function selectRu(id) { ruId.value = id || null }
  function setFather(name) { father.value = name || '' }

  /** Clear the fields and results (the loaded zhuz list is kept). */
  function clear() {
    seq++
    ruSeq++
    query.value   = ''
    father.value  = ''
    zhuzId.value  = null
    ruId.value    = null
    ruList.value  = []
    ruStatus.value = 'idle'
    results.value = []
    truncated.value = false
    resultsFor.value = ''
    error.value   = null
    loading.value = false
  }

  function reset() {
    clear()
    listSeq++
    zhuzList.value = []
    zhuzFailed.value = false
  }

  // Results depend on what the signed-in user may see: drop them when the
  // user changes (login, logout, account deletion), like the tree store.
  const auth = useAuthStore()
  watch(() => auth.token, reset, { flush: 'sync' })

  return {
    query, father, zhuzId, ruId, results, truncated, loading, error, zhuzList, zhuzFailed, ruList, ruStatus,
    resultsFor, params, paramsKey,
    search, loadZhuz, selectZhuz, selectRu, setFather, clear, reset,
  }
})
