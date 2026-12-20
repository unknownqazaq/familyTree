import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '../api'
import { useAuthStore } from './auth'

/** How many requests, new records, edits and deletions wait for a moderator (menu and tabs). */
export const useModerationStore = defineStore('moderation', () => {
  const auth = useAuthStore()
  const requests = ref(0)
  const pending = ref(0)
  const edits = ref(0)
  const deletions = ref(0)
  const total = computed(() => requests.value + pending.value + edits.value + deletions.value)
  let seq = 0

  /** Staff only. On failure the last known numbers stay. */
  async function loadCounts() {
    if (!auth.isStaff) return
    const mine = ++seq
    try {
      const { data } = await api.get('/admin/moderation/counts')
      if (mine !== seq) return
      requests.value = data?.requests || 0
      pending.value = data?.pending || 0
      edits.value = data?.edits || 0
      deletions.value = data?.deletions || 0
    } catch {
      // the menu simply shows no fresh number
    }
  }

  function reset() {
    seq++
    requests.value = 0
    pending.value = 0
    edits.value = 0
    deletions.value = 0
  }
  watch(() => auth.token, reset, { flush: 'sync' })

  return { requests, pending, edits, deletions, total, loadCounts, reset }
})
