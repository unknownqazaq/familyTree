import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { persons as fixture, GRANDCHILD_IDS } from './fixtures/shejireTree'

vi.mock('../api', () => ({ default: { get: vi.fn() } }))
import api from '../api'
import { useTreeStore } from '../stores/tree'

const notFound = () => Object.assign(new Error('x'), { response: { status: 404 } })
let failChildrenOf

function mockApi() {
  api.get.mockImplementation(async (url) => {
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
  })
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
