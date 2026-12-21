import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { persons as fixture, GRANDCHILD_IDS } from './fixtures/shejireTree'

vi.mock('../api', () => ({ default: { get: vi.fn() } }))
import api from '../api'
import { useTreeStore } from '../stores/tree'
import { withAncestors } from './helpers/ancestors'

const notFound = () => Object.assign(new Error('x'), { response: { status: 404 } })
let failChildrenOf

function mockApi() {
  api.get.mockImplementation(withAncestors(async (url) => {
    let m = url.match(/^\/persons\/(\d+)\/children$/)
    if (m) {
      const id = Number(m[1])
      if (failChildrenOf.has(id)) throw Object.assign(new Error('boom'), { response: { status: 500 } })
      return { data: fixture.filter((p) => p.parent_id === id) }
    }
    m = url.match(/^\/persons\/(\d+)$/)
    if (m) {
      const p = fixture.find((x) => x.id === Number(m[1]))
      if (!p) throw notFound()
      return { data: { ...p } }
    }
    throw notFound()
  }))
}

describe('loadFocus', () => {
  let store
  beforeEach(() => {
    setActivePinia(createPinia())
    failChildrenOf = new Set()
    mockApi()
    store = useTreeStore()
  })

  it('loads ancestors and their children', async () => {
    const result = await store.loadFocus(6)
    const ids = store.persons.map((p) => p.id)
    for (const id of [1, 2, 4, 6, ...GRANDCHILD_IDS]) expect(ids).toContain(id)
    for (const id of [1, 2, 4, 6]) expect(store.loadedParentIds.has(id)).toBe(true)
    expect(result.id).toBe(6)
  })

  it('returns null for an unknown person', async () => {
    expect(await store.loadFocus(999)).toBeNull()
  })

  it('survives a failing children request', async () => {
    failChildrenOf.add(2)
    const result = await store.loadFocus(6)
    expect(result.id).toBe(6)
    expect(store.loadedParentIds.has(4)).toBe(true)
    expect(store.loadedParentIds.has(6)).toBe(true)
    expect(store.loadedParentIds.has(2)).toBe(false)
    expect(store.loadingNodeIds.size).toBe(0)
  })

  it('has no duplicate ids on concurrent calls', async () => {
    await Promise.all([store.loadFocus(6), store.loadFocus(5)])
    const ids = store.persons.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('loadDescendantCount', () => {
  let store
  beforeEach(() => {
    setActivePinia(createPinia())
    failChildrenOf = new Set()
    mockApi()
    store = useTreeStore()
    store.persons = fixture.map((p) => ({ ...p }))
    store.loadedParentIds = new Set([1])
  })

  it('merges descendants_count into the cached record without touching the rest of the cache', async () => {
    const base = api.get.getMockImplementation()
    api.get.mockImplementation(async (url) => (url === '/persons/4' ? { data: { ...fixture.find((p) => p.id === 4), descendants_count: 53 } } : base(url)))
    const before = store.persons.length
    await store.loadDescendantCount(4)
    expect(store.persons.find((p) => p.id === 4).descendants_count).toBe(53)
    expect(store.persons).toHaveLength(before)
    expect([...store.loadedParentIds]).toEqual([1])
  })

  it('leaves the record alone when the answer has no count (old backend) or the request fails', async () => {
    const snapshot = JSON.parse(JSON.stringify(store.persons))
    await store.loadDescendantCount(4)
    expect(store.persons).toEqual(snapshot) // no field added, no other record touched
    await expect(store.loadDescendantCount(999)).resolves.toBeUndefined()
    expect(store.persons).toEqual(snapshot)
    // a failing request (not just a missing field) keeps the record too
    api.get.mockImplementation(async () => { throw new Error('boom') })
    await expect(store.loadDescendantCount(4)).resolves.toBeUndefined()
    expect(store.persons).toEqual(snapshot)
  })

  it('an older answer for the same id never overwrites a newer one', async () => {
    const resolvers = []
    api.get.mockImplementation(() => new Promise((r) => resolvers.push(r)))
    const older = store.loadDescendantCount(4)
    const newer = store.loadDescendantCount(4)
    resolvers[1]({ data: { id: 4, descendants_count: 20 } })
    await newer
    resolvers[0]({ data: { id: 4, descendants_count: 10 } })
    await older
    expect(store.persons.find((p) => p.id === 4).descendants_count).toBe(20)
  })

  it('answers for different ids do not cancel each other', async () => {
    const resolvers = {}
    api.get.mockImplementation((url) => new Promise((r) => (resolvers[url] = r)))
    const a = store.loadDescendantCount(4)
    const b = store.loadDescendantCount(6)
    resolvers['/persons/4']({ data: { id: 4, descendants_count: 1 } })
    resolvers['/persons/6']({ data: { id: 6, descendants_count: 2 } })
    await Promise.all([a, b])
    expect(store.persons.find((p) => p.id === 4).descendants_count).toBe(1)
    expect(store.persons.find((p) => p.id === 6).descendants_count).toBe(2)
  })

  it('drops an answer that arrives after a store reset', async () => {
    let resolve
    api.get.mockImplementation(() => new Promise((r) => (resolve = r)))
    const p = store.loadDescendantCount(4)
    store.reset()
    store.persons = fixture.map((x) => ({ ...x }))
    resolve({ data: { id: 4, descendants_count: 9 } })
    await p
    expect(store.persons.find((x) => x.id === 4).descendants_count).toBeUndefined()
  })
})
