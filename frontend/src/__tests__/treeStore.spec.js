import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { persons as fixture, loadedParentIds as fixtureLoaded, GRANDCHILD_IDS } from './fixtures/shejireTree'

vi.mock('../api', () => ({ default: { get: vi.fn() } }))
import api from '../api'
import { useTreeStore } from '../stores/tree'

let store
beforeEach(() => {
  setActivePinia(createPinia())
  api.get.mockReset()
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

describe('searchPersons ordering', () => {
  it('an older response arriving after a newer one does not overwrite it', async () => {
    const resolvers = {}
    api.get.mockImplementation(
      (url) =>
        new Promise((resolve) => {
          resolvers[decodeURIComponent(url.split('q=')[1])] = resolve
        }),
    )
    const first = store.searchPersons('ab')
    const second = store.searchPersons('abc')
    resolvers.abc({ data: [{ id: 2, name: 'abc' }] })
    await second
    resolvers.ab({ data: [{ id: 1, name: 'ab' }] })
    await first
    expect(store.searchResults).toEqual([{ id: 2, name: 'abc' }])
  })

  it('a short query clears results and drops a pending older response', async () => {
    let resolveOld
    api.get.mockImplementation(() => new Promise((resolve) => (resolveOld = resolve)))
    const old = store.searchPersons('ab')
    await store.searchPersons('a')
    resolveOld({ data: [{ id: 1, name: 'ab' }] })
    await old
    expect(store.searchResults).toEqual([])
  })
})

describe('loadAncestorChain status', () => {
  const byId = (map) => (url) => {
    const id = Number(url.split('/').pop())
    const v = map[id]
    if (v instanceof Error || (v && v.response)) return Promise.reject(v)
    return Promise.resolve({ data: v })
  }

  it("loadAncestorChain returns 'root' when the chain reaches a root", async () => {
    api.get.mockImplementation(byId({
      3: { id: 3, parent_id: 2 }, 2: { id: 2, parent_id: 1 }, 1: { id: 1, parent_id: null },
    }))
    expect(await store.loadAncestorChain(3)).toBe('root')
    expect(store.persons.map((p) => p.id).sort()).toEqual([1, 2, 3])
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
    expect(api.get.mock.calls.map(([u]) => u)).toEqual(['/persons/2', '/persons/1'])
    expect(store.persons.map((p) => p.id).sort()).toEqual([1, 2, 3, 4])
  })

  it('a known-hidden ancestor cut is not re-requested, even from another descendant', async () => {
    api.get.mockImplementation(byId({ 3: { id: 3, parent_id: 2 }, 2: { response: { status: 404 } }, 5: { id: 5, parent_id: 3 } }))
    expect(await store.loadAncestorChain(3)).toBe('hidden')
    api.get.mockClear()
    expect(await store.loadAncestorChain(5)).toBe('hidden')
    expect(api.get.mock.calls.map(([u]) => u)).toEqual(['/persons/5'])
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
