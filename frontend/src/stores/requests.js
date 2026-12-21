import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import api from '../api'
import { useAuthStore } from './auth'

/** How many of the user's requests have an answer they have not looked at (menu). */
export const useRequestsStore = defineStore('requests', () => {
  const auth = useAuthStore()
  const unseen = ref(0)
  let seq = 0
  /** Changes with the account: what was asked for the former one is dropped. */
  let account = 0

  /** Signed-in users only. On failure the last known number stays. */
  async function loadUnseen() {
    if (!auth.isAuthenticated) return
    const mine = ++seq
    try {
      const { data } = await api.get('/requests/unseen')
      if (mine === seq) unseen.value = data?.count || 0
    } catch {
      // the menu simply shows no fresh number
    }
  }

  /** The answers are on the screen. The server is told now; if the call fails, they count as new next time. */
  async function markSeen() {
    const mine = account
    try {
      await api.put('/requests/seen')
    } catch {
      return
    }
    if (mine !== account) return
    seq++ // a count asked for before this is out of date
    unseen.value = 0
  }

  function reset() {
    seq++
    account++
    unseen.value = 0
  }
  watch(() => auth.token, reset, { flush: 'sync' })

  return { unseen, loadUnseen, markSeen, reset }
})
