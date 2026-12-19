import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('../api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

import api from '../api'
import { useSearchStore } from '../stores/search'
import { useAuthStore } from '../stores/auth'

describe('search store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('clears results when the signed-in user changes', async () => {
    const auth = useAuthStore()
    auth.token = 'token-of-user-u'
    const search = useSearchStore()
    api.get.mockResolvedValue({ data: [{ id: 7, name: 'Private' }] })
    await search.search('Pri')
    expect(search.results).toHaveLength(1)

    auth.logout()

    expect(search.results).toEqual([])
    expect(search.query).toBe('')
    expect(search.loading).toBe(false)
  })

  it('drops a response that arrives after the user changed', async () => {
    const auth = useAuthStore()
    auth.token = 'token-of-user-u'
    const search = useSearchStore()
    let resolve
    api.get.mockReturnValue(new Promise(r => { resolve = r }))
    const pending = search.search('Pri')

    auth.logout()
    resolve({ data: [{ id: 7, name: 'Private' }] })
    await pending

    expect(search.results).toEqual([])
    expect(search.loading).toBe(false)
  })

  it('keeps only the latest of two overlapping searches', async () => {
    const search = useSearchStore()
    let first
    api.get
      .mockReturnValueOnce(new Promise(r => { first = r }))
      .mockResolvedValueOnce({ data: [{ id: 2, name: 'New' }] })
    const p1 = search.search('Old')
    await search.search('New')
    first({ data: [{ id: 1, name: 'Old' }] })
    await p1

    expect(search.results.map(p => p.id)).toEqual([2])
  })
})
