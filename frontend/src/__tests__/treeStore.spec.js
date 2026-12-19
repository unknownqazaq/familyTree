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
