import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { persons as fixture, loadedParentIds as fixtureLoaded, GRANDCHILD_IDS } from './fixtures/shejireTree'

vi.mock('../api', () => ({ default: { get: vi.fn(), put: vi.fn() } }))
import api from '../api'
import { useTreeStore } from '../stores/tree'
import { computeVisibleNodes } from '../utils/treeAccordion'
import { buildChildrenByParentId } from '../utils/treeUtils'
import { withAncestors } from './helpers/ancestors'

let store
beforeEach(() => {
  setActivePinia(createPinia())
  api.get.mockReset()
  api.put.mockReset()
  store = useTreeStore()
})

describe('removePersonFromStore (backend ON DELETE SET NULL)', () => {
  beforeEach(() => {
    store.persons = fixture.map((p) => ({ ...p }))
    store.loadedParentIds = new Set(fixtureLoaded)
  })

  it('removes only the person; its direct children become roots with their subtrees kept', () => {
    store.removePersonFromStore(4)
    const byId = new Map(store.persons.map((p) => [p.id, p]))
    expect(byId.has(4)).toBe(false)
    expect(byId.get(6).parent_id).toBeNull()
    for (const id of GRANDCHILD_IDS) expect(byId.get(id).parent_id).toBe(6)
    expect(store.loadedParentIds.has(4)).toBe(false)
    expect(store.loadedParentIds.has(6)).toBe(true)
  })

  it('a loaded parent left without children loses has_children', () => {
    store.removePersonFromStore(6)
    expect(store.persons.find((p) => p.id === 4).has_children).toBe(false)
    // Орта жүз still has Арғын
    store.removePersonFromStore(4)
    expect(store.persons.find((p) => p.id === 2).has_children).toBe(true)
  })
})

describe('loadAncestorChain status', () => {
  const byId = (map) => withAncestors((url) => {
    const id = Number(url.split('/').pop())
    const v = map[id]
    if (v instanceof Error || (v && v.response)) return Promise.reject(v)
    return Promise.resolve({ data: v })
  })

  it("loadAncestorChain returns 'root' when the chain reaches a root", async () => {
    api.get.mockImplementation(byId({
      3: { id: 3, parent_id: 2 }, 2: { id: 2, parent_id: 1 }, 1: { id: 1, parent_id: null },
    }))
    expect(await store.loadAncestorChain(3)).toBe('root')
    expect(store.persons.map((p) => p.id).sort()).toEqual([1, 2, 3])
  })

  it('a whole chain comes in one request, not one per generation', async () => {
    const map = {}
    for (let id = 1; id <= 12; id++) map[id] = { id, parent_id: id > 1 ? id - 1 : null }
    api.get.mockImplementation(byId(map))
    expect(await store.loadAncestorChain(12)).toBe('root')
    expect(api.get.mock.calls.map(([u]) => u)).toEqual(['/persons/12/ancestors'])
    expect(store.persons).toHaveLength(12)
  })

  it.each([[403, 'hidden'], [404, 'hidden'], [500, 'error']])(
    'a chain the server ends with %i is %s, and that ancestor is asked about once',
    async (status, result) => {
      api.get.mockResolvedValue({ data: { persons: [{ id: 3, parent_id: 2 }], stop: { id: 2, status } } })
      expect(await store.loadAncestorChain(3)).toBe(result)
      expect(api.get).toHaveBeenCalledTimes(1)
    },
  )

  it("the person itself refused with 403 is 'hidden', as with 404", async () => {
    api.get.mockRejectedValue(Object.assign(new Error('denied'), { response: { status: 403 } }))
    expect(await store.loadAncestorChain(3)).toBe('hidden')
  })

  it('stops at a record already in the store and keeps the cached one', async () => {
    store.persons = [{ id: 2, parent_id: 1, name: 'cached' }, { id: 1, parent_id: null }]
    api.get.mockResolvedValue({ data: { persons: [{ id: 3, parent_id: 2 }, { id: 2, parent_id: 1, name: 'fresh' }, { id: 1, parent_id: null }], stop: null } })
    expect(await store.loadAncestorChain(3)).toBe('root')
    expect(store.persons.map((p) => p.id).sort()).toEqual([1, 2, 3])
    expect(store.persons.find((p) => p.id === 2).name).toBe('cached')
  })

  it("returns 'hidden' on a 404 in the middle", async () => {
    api.get.mockImplementation(byId({ 3: { id: 3, parent_id: 2 }, 2: { response: { status: 404 } } }))
    expect(await store.loadAncestorChain(3)).toBe('hidden')
    expect(store.persons.map((p) => p.id)).toEqual([3])
  })

  it("returns 'error' on a network failure", async () => {
    api.get.mockImplementation(byId({ 3: { id: 3, parent_id: 2 }, 2: new Error('Network Error') }))
    expect(await store.loadAncestorChain(3)).toBe('error')
  })

  it('uses the store for already-loaded ancestors', async () => {
    store.persons = [{ id: 2, parent_id: 1 }, { id: 1, parent_id: null }]
    api.get.mockImplementation(byId({ 3: { id: 3, parent_id: 2 } }))
    expect(await store.loadAncestorChain(3)).toBe('root')
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it('remembers how a cut chain ended', async () => {
    api.get.mockImplementation(byId({ 3: { id: 3, parent_id: 2 }, 2: { response: { status: 404 } } }))
    expect(await store.loadAncestorChain(3)).toBe('hidden')
    api.get.mockClear()
    expect(await store.loadAncestorChain(3)).toBe('hidden')
    expect(api.get).not.toHaveBeenCalled()
  })

  it('a retry with the same id resumes from an ancestor cut by a network error', async () => {
    const map = { 4: { id: 4, parent_id: 3 }, 3: { id: 3, parent_id: 2 }, 2: new Error('Network Error'), 1: { id: 1, parent_id: null } }
    api.get.mockImplementation(byId(map))
    expect(await store.loadAncestorChain(4)).toBe('error')
    map[2] = { id: 2, parent_id: 1 }
    api.get.mockClear()
    expect(await store.loadAncestorChain(4)).toBe('root')
    expect(api.get.mock.calls.map(([u]) => u)).toEqual(['/persons/2/ancestors'])
    expect(store.persons.map((p) => p.id).sort()).toEqual([1, 2, 3, 4])
  })

  it('a known-hidden ancestor cut is not re-requested, even from another descendant', async () => {
    api.get.mockImplementation(byId({ 3: { id: 3, parent_id: 2 }, 2: { response: { status: 404 } }, 5: { id: 5, parent_id: 3 } }))
    expect(await store.loadAncestorChain(3)).toBe('hidden')
    api.get.mockClear()
    expect(await store.loadAncestorChain(5)).toBe('hidden')
    expect(api.get.mock.calls.map(([u]) => u)).toEqual(['/persons/5/ancestors'])
  })

  it('a chain that stays cut by errors does not loop', async () => {
    api.get.mockImplementation(byId({ 3: { id: 3, parent_id: 2 }, 2: new Error('Network Error') }))
    expect(await store.loadAncestorChain(3)).toBe('error')
    api.get.mockClear()
    expect(await store.loadAncestorChain(3)).toBe('error')
    expect(api.get).toHaveBeenCalledTimes(1)
  })
})

describe('fetchPersonResult', () => {
  it("reports 'ok', 'notFound' (404) or 'error' without touching loading/error", async () => {
    api.get.mockImplementation(async (url) => {
      if (url === '/persons/1') return { data: { id: 1, name: 'A' } }
      if (url === '/persons/2') throw Object.assign(new Error('nf'), { response: { status: 404 } })
      throw new Error('Network Error')
    })
    expect(await store.fetchPersonResult(1)).toEqual({ status: 'ok', person: { id: 1, name: 'A' } })
    expect(await store.fetchPersonResult(2)).toEqual({ status: 'notFound', person: null })
    expect(await store.fetchPersonResult(3)).toEqual({ status: 'error', person: null })
    expect(store.loading).toBe(false)
    expect(store.error).toBe(null)
  })
})

describe('fetchNodeChildren with wives', () => {
  const wivesList = [
    { id: 96, name: '18.Жанжігіт', parent_id: 95, has_children: true },
    { id: 103, name: 'Күнбөпе', parent_id: 96, kind: 'wife', has_children: true },
    { id: 107, name: 'Жүзбике', parent_id: 96, kind: 'wife', has_children: true },
    { id: 120, name: 'Жас', parent_id: 96, kind: 'wife', has_children: false },
    { id: 130, name: 'Ұлы', parent_id: 96, has_children: true },
    { id: 201, name: 'Байғазы', parent_id: 103, has_children: true },
    { id: 204, name: 'Жанторы', parent_id: 107, has_children: false },
  ]
  const urls = () => api.get.mock.calls.map(([u]) => u)

  beforeEach(() => {
    api.get.mockImplementation(async (url) => {
      const id = Number(url.match(/^\/persons\/(\d+)\/children$/)[1])
      return { data: wivesList.filter((p) => p.parent_id === id) }
    })
  })

  it("loads the husband's children, then the children of every wife that has some", async () => {
    store.persons = [{ ...wivesList[0] }]
    await store.fetchNodeChildren(96)
    expect(urls()).toEqual(['/persons/96/children', '/persons/103/children', '/persons/107/children'])
    for (const id of [96, 103, 107]) expect(store.loadedParentIds.has(id)).toBe(true)
    const ids = store.persons.map((p) => p.id)
    for (const id of [103, 107, 120, 130, 201, 204]) expect(ids).toContain(id)
    expect(store.loadingNodeIds.size).toBe(0)
    // the childless wife is not fetched, yet the tree knows the husband's count
    expect(urls()).not.toContain('/persons/120/children')
    const persons = store.persons
    const personById = new Map(persons.map((p) => [p.id, p]))
    const { nodes } = computeVisibleNodes({
      personById,
      childrenByParentId: buildChildrenByParentId(persons),
      rootIds: [96],
      loadedParentIds: store.loadedParentIds,
      selectedId: 96,
    })
    expect(nodes.find((n) => n.id === 96).childCount).toBe(3) // Ұлы, Байғазы, Жанторы
    expect(nodes.find((n) => n.id === 120)).toMatchObject({ kind: 'mother', empty: true, childCount: 0 })
  })

  it('does not reload a wife already loaded, nor one loading in parallel', async () => {
    store.loadedParentIds = new Set([103])
    await Promise.all([store.fetchNodeChildren(96), store.fetchNodeChildren(107)])
    expect(urls().filter((u) => u === '/persons/107/children')).toHaveLength(1)
    expect(urls()).not.toContain('/persons/103/children')
  })

  it("a wife's children loaded after a reset are dropped", async () => {
    let release
    api.get.mockImplementation(async (url) => {
      if (url === '/persons/103/children') await new Promise((r) => (release = r))
      const id = Number(url.match(/^\/persons\/(\d+)\/children$/)[1])
      return { data: wivesList.filter((p) => p.parent_id === id) }
    })
    const load = store.fetchNodeChildren(96)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    store.reset()
    release()
    await load.catch(() => {})
    expect(store.persons).toEqual([])
    expect(store.loadedParentIds.size).toBe(0)
  })
})

describe('saveChildOrder', () => {
  // 18.Жанжігіт (96) with a direct son and two wives, no order set yet;
  // another parent's children must stay as they are.
  const family = () => [
    { id: 95, name: 'Бөрте', parent_id: null, has_children: true },
    { id: 96, name: '18.Жанжігіт', parent_id: 95, has_children: true },
    { id: 103, name: 'Күнбөпе', parent_id: 96, kind: 'wife', has_children: true },
    { id: 107, name: 'Жүзбике', parent_id: 96, kind: 'wife', has_children: true },
    { id: 130, name: 'Ұлы', parent_id: 96, has_children: false },
    { id: 201, name: 'Байғазы', parent_id: 103, has_children: true },
  ]
  const kidsOf = (id) => buildChildrenByParentId(store.persons).get(id)

  beforeEach(() => {
    store.persons = family()
    store.loadedParentIds = new Set([95, 96, 103])
  })

  it('PUTs the ids and the children follow the server order', async () => {
    expect(kidsOf(96)).toEqual([107, 103, 130]) // by name before
    api.put.mockResolvedValue({
      data: [
        { id: 103, name: 'Күнбөпе', parent_id: 96, kind: 'wife', has_children: true, sort_order: 1 },
        { id: 130, name: 'Ұлы', parent_id: 96, has_children: false, sort_order: 2 },
        { id: 107, name: 'Жүзбике', parent_id: 96, kind: 'wife', has_children: true, sort_order: 3 },
      ],
    })
    await expect(store.saveChildOrder(96, [103, 130, 107])).resolves.toBe(true)
    expect(api.put).toHaveBeenCalledWith('/persons/96/children/order', { ids: [103, 130, 107] })
    expect(kidsOf(96)).toEqual([103, 130, 107])
    expect(store.persons.find((p) => p.id === 107).sort_order).toBe(3)
    // Nothing else is touched or duplicated.
    expect(store.persons).toHaveLength(6)
    expect(kidsOf(103)).toEqual([201])
    expect(store.persons.find((p) => p.id === 103).has_children).toBe(true)
  })

  it('on failure resolves false and leaves the store as it was', async () => {
    const before = store.persons
    api.put.mockRejectedValue(Object.assign(new Error('403'), { response: { status: 403 } }))
    await expect(store.saveChildOrder(96, [103, 130, 107])).resolves.toBe(false)
    expect(store.persons).toBe(before)
    expect(kidsOf(96)).toEqual([107, 103, 130])
  })

  it('an answer arriving after a reset (user change) is not written', async () => {
    let release
    api.put.mockImplementation(() => new Promise((r) => (release = r)))
    const saving = store.saveChildOrder(96, [130, 103, 107])
    store.reset()
    release({ data: [{ id: 130, name: 'Ұлы', parent_id: 96, sort_order: 1 }] })
    await saving
    expect(store.persons).toEqual([])
  })
})

describe('refreshChildren', () => {
  const kid = (id, parent_id, extra = {}) => ({ id, parent_id, name: `p${id}`, kind: 'person', has_children: false, ...extra })
  /** Answers by parent; an Error rejects. */
  const answer = (lists) =>
    api.get.mockImplementation((url) => {
      const list = lists[Number(url.split('/')[2])] ?? []
      return list instanceof Error ? Promise.reject(list) : Promise.resolve({ data: list })
    })
  const ids = () => store.persons.map((p) => p.id).sort((a, b) => a - b)
  const get = (id) => store.persons.find((p) => p.id === id)

  beforeEach(() => {
    store.persons = [
      kid(1, null, { has_children: true, children_count: 3 }),
      kid(2, 1, { has_children: true, descendants: 9 }),
      kid(3, 1, { has_children: true }),
      kid(4, 1),
      kid(20, 2), // an opened branch
      kid(30, 3, { has_children: true }),
      kid(31, 30),
    ]
    store.loadedParentIds = new Set([1, 2, 3, 30])
  })

  it('the deleted leaves, the renamed is updated, the new is added, opened branches stay', async () => {
    answer({ 1: [kid(2, 1, { name: 'New name', has_children: true }), kid(3, 1, { has_children: true }), kid(5, 1)] })
    await store.refreshChildren([1])
    expect(api.get.mock.calls).toEqual([['/persons/1/children'], ['/persons/4']]) // where has 4 gone?
    expect(ids()).toEqual([1, 2, 3, 5, 20, 30, 31])
    expect(get(2)).toMatchObject({ name: 'New name', descendants: 9 })
    expect([...store.loadedParentIds].sort()).toEqual([1, 2, 3, 30])
  })

  it('whoever moves between two parents keeps the branch; the one left alone has no children', async () => {
    answer({ 3: [], 4: [kid(30, 4, { has_children: true })] })
    await store.refreshChildren([3, 4, 3])
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(get(30).parent_id).toBe(4)
    expect(get(31).parent_id).toBe(30)
    expect([get(3).has_children, get(4).has_children]).toEqual([false, true])
    expect([...store.loadedParentIds].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 30])
  })

  it('moved to a parent who is not in the store: leaves with everyone below', async () => {
    answer({ 3: [], 777: [kid(30, 777, { has_children: true })] })
    await store.refreshChildren([777, 3])
    expect(ids()).toEqual([1, 2, 3, 4, 20])
    expect(store.loadedParentIds.has(30)).toBe(false)
  })

  it('a new wife comes with her children, whatever the order of the parents', async () => {
    const wife = kid(6, 1, { kind: 'wife', has_children: true })
    answer({ 6: [kid(4, 6)], 1: [kid(2, 1, { has_children: true }), kid(3, 1, { has_children: true }), wife] })
    await store.refreshChildren([6, 1])
    expect(get(4).parent_id).toBe(6)
    expect(store.loadedParentIds.has(6)).toBe(true)
  })

  it('a wife nobody asked about: her sons are loaded, they stand in his column', async () => {
    const wife = kid(6, 4, { kind: 'wife', has_children: true })
    answer({ 4: [wife], 6: [kid(7, 6)] })
    await store.refreshChildren([4])
    expect(get(7).parent_id).toBe(6)
  })

  it('an answer after a reset is dropped', async () => {
    let release
    api.get.mockImplementation(() => new Promise((r) => (release = r)))
    const refreshing = store.refreshChildren([1])
    store.reset()
    release({ data: [kid(5, 1)] })
    await refreshing
    expect(store.persons).toEqual([])
  })

  it('one who has become a root stays, with the branch below; the deleted one is asked about and leaves', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/persons/30') return Promise.resolve({ data: { id: 30, name: 'Root now', parent_id: null } })
      if (url === '/persons/4') return Promise.reject(Object.assign(new Error('gone'), { response: { status: 404 } }))
      const list = { 3: [], 1: [kid(2, 1, { has_children: true }), kid(3, 1, { has_children: true })] }[Number(url.split('/')[2])]
      return Promise.resolve({ data: list ?? [] })
    })
    await store.refreshChildren([1, 3])
    expect(ids()).toEqual([1, 2, 3, 20, 30, 31])
    expect(get(30)).toMatchObject({ parent_id: null, name: 'Root now', has_children: true })
    expect(store.loadedParentIds.has(30)).toBe(true)
  })

  it('an older answer for the same parent does not overwrite a newer one', async () => {
    const releases = []
    api.get.mockImplementation(() => new Promise((r) => releases.push(r)))
    const first = store.refreshChildren([3])
    const second = store.refreshChildren([3])
    releases[1]({ data: [kid(30, 3, { has_children: true }), kid(32, 3)] })
    await second
    releases[0]({ data: [kid(30, 3, { has_children: true, name: 'Old' })] })
    await first
    expect(ids()).toEqual([1, 2, 3, 4, 20, 30, 31, 32])
    expect(get(30).name).toBe('p30')
  })

  it('a failed request rejects, what was there stays and will be asked for again', async () => {
    answer({ 1: new Error('Network Error'), 3: [] })
    await expect(store.refreshChildren([1, 3])).rejects.toThrow('Network Error')
    expect(ids()).toEqual([1, 2, 3, 4, 20])
    expect([...store.loadedParentIds].sort()).toEqual([2, 3])
  })
})
