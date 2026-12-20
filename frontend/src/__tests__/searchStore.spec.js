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

  it('sends q, father, zhuz_id, ru_id', async () => {
    const search = useSearchStore()
    api.get.mockResolvedValue({ data: [] })
    search.query = ' Құсайын '
    search.father = 'Сақаба'
    search.zhuzId = 2
    search.ruId = 3
    await search.search()
    expect(api.get).toHaveBeenCalledWith('/persons/search', {
      params: { q: 'Құсайын', father: 'Сақаба', zhuz_id: 2, ru_id: 3 },
    })
  })

  it('records the truncation header of the answer', async () => {
    const search = useSearchStore()
    search.query = 'Құсайын'
    api.get.mockResolvedValueOnce({ data: [{ id: 1 }], headers: { 'x-search-truncated': 'true' } })
    await search.search()
    expect(search.truncated).toBe(true)
    api.get.mockResolvedValueOnce({ data: [{ id: 1 }], headers: {} })
    await search.search()
    expect(search.truncated).toBe(false)
  })

  it('searches by father alone', async () => {
    const search = useSearchStore()
    api.get.mockResolvedValue({ data: [{ id: 1, name: 'Құсайын' }] })
    search.query = ''
    search.father = 'Сақаба'
    await search.search()
    expect(api.get).toHaveBeenCalledWith('/persons/search', { params: { father: 'Сақаба' } })
    expect(search.results).toHaveLength(1)
  })

  it('drops a term shorter than two characters and skips the request when none is left', async () => {
    const search = useSearchStore()
    api.get.mockResolvedValue({ data: [] })
    search.query = 'Құсайын'
    search.father = ' С '
    await search.search()
    expect(api.get).toHaveBeenLastCalledWith('/persons/search', { params: { q: 'Құсайын' } })

    api.get.mockClear()
    search.query = 'Қ'
    search.zhuzId = 2
    await search.search()
    expect(api.get).not.toHaveBeenCalled()
    expect(search.results).toEqual([])
    expect(search.error).toBe(null)
  })

  it('counts characters, not bytes: a two-letter Kazakh name is searched', async () => {
    const search = useSearchStore()
    api.get.mockResolvedValue({ data: [] })
    search.query = 'Әй'
    await search.search()
    expect(api.get).toHaveBeenCalledWith('/persons/search', { params: { q: 'Әй' } })
  })

  it('loads the zhuz list from the first root', async () => {
    const search = useSearchStore()
    api.get.mockImplementation(async (url) => {
      if (url === '/tree/roots') return { data: [{ id: 84, name: 'Алаш' }] }
      if (url === '/persons/84/children') {
        return { data: [{ id: 86, name: 'Орта жүз' }, { id: 90, name: 'Әйелі', kind: 'wife' }] }
      }
      throw new Error('unexpected ' + url)
    })
    await search.loadZhuz()
    expect(search.zhuzList.map((p) => p.id)).toEqual([86])
  })

  it('selecting a zhuz clears ru and loads its rus', async () => {
    const search = useSearchStore()
    api.get.mockImplementation(async (url) => {
      if (url === '/persons/86/children') return { data: [{ id: 3, name: 'Керей' }, { id: 4, name: 'Найман' }] }
      throw new Error('unexpected ' + url)
    })
    search.zhuzId = 85
    search.ruId = 7
    search.ruList = [{ id: 7, name: 'Old' }]
    await search.selectZhuz(86)
    expect(search.zhuzId).toBe(86)
    expect(search.ruId).toBe(null)
    expect(search.ruList.map((p) => p.id)).toEqual([3, 4])

    await search.selectZhuz(null)
    expect(search.zhuzId).toBe(null)
    expect(search.ruList).toEqual([])
  })

  it('a slower ru list for an earlier zhuz does not overwrite the current one', async () => {
    const search = useSearchStore()
    let slow
    api.get.mockImplementation((url) => {
      if (url === '/persons/85/children') return new Promise((r) => { slow = r })
      return Promise.resolve({ data: [{ id: 3, name: 'Керей' }] })
    })
    const first = search.selectZhuz(85)
    await search.selectZhuz(86)
    slow({ data: [{ id: 9, name: 'Дулат' }] })
    await first
    expect(search.ruList.map((p) => p.id)).toEqual([3])
  })

  it('setFather and selectRu set the filters', () => {
    const search = useSearchStore()
    search.setFather('Сақаба')
    search.selectRu(3)
    expect(search.father).toBe('Сақаба')
    expect(search.ruId).toBe(3)
  })
})
