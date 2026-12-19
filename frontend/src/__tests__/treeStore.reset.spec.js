/**
 * Tree store reset on a user change: nothing loaded for one user (or for the
 * anonymous visitor) survives a login/logout, and a load in flight during the
 * reset does not put old records back afterwards.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }))
import api from '../api'
import { useTreeStore } from '../stores/tree'
import { useAuthStore } from '../stores/auth'
import { safeRemoveItem } from '../utils/storage'

const P = (id, parent_id) => ({ id, name: `N${id}`, parent_id, has_children: true })
// 1 → 2 (private for the signed-in user) → 3
let db
let overrides

const notFound = () => Object.assign(new Error('404'), { response: { status: 404 } })

function deferred() {
  let resolve
  const promise = new Promise((res) => {
    resolve = res
  })
  return { promise, resolve }
}

let store
let auth
beforeEach(() => {
  safeRemoveItem('access_token')
  safeRemoveItem('refresh_token')
  setActivePinia(createPinia())
  db = new Map([P(1, null), P(2, 1), P(3, 2)].map((p) => [p.id, p]))
  overrides = new Map()
  api.get.mockReset()
  api.post.mockReset()
  api.delete.mockReset()
  api.get.mockImplementation(async (url) => {
    if (overrides.has(url)) return overrides.get(url)()
    if (url === '/auth/me') return { data: { id: 7, role: 'user' } }
    let m = url.match(/^\/persons\/(\d+)\/children$/)
    if (m) return { data: [...db.values()].filter((p) => p.parent_id === Number(m[1])).map((p) => ({ ...p })) }
    m = url.match(/^\/persons\/(\d+)$/)
    if (m) {
      const p = db.get(Number(m[1]))
      if (!p) throw notFound()
      return { data: { ...p } }
    }
    if (url === '/tree/roots') return { data: [...db.values()].filter((p) => p.parent_id == null) }
    if (url.startsWith('/persons/search')) return { data: [{ ...db.get(1) }] }
    throw notFound()
  })
  api.post.mockResolvedValue({ data: { access_token: 'a', refresh_token: 'r' } })
  api.delete.mockResolvedValue({})
  store = useTreeStore()
  auth = useAuthStore()
})

afterEach(() => {
  safeRemoveItem('access_token')
  safeRemoveItem('refresh_token')
})

const calls = (url) => api.get.mock.calls.filter(([u]) => u === url).length

describe('tree store reset()', () => {
  it('clears persons, search results and the loaded/loading sets', async () => {
    await store.loadFocus(3)
    await store.searchPersons('N1')
    expect(store.persons.length).toBeGreaterThan(0)
    expect(store.searchResults.length).toBe(1)
    expect(store.loadedParentIds.size).toBeGreaterThan(0)
    const epoch = store.epoch
    store.reset()
    expect(store.persons).toEqual([])
    expect(store.searchResults).toEqual([])
    expect(store.loadedParentIds.size).toBe(0)
    expect(store.loadingNodeIds.size).toBe(0)
    expect(store.epoch).toBe(epoch + 1)
  })

  it('forgets a hidden (404) ancestor, so it is requested again', async () => {
    db.delete(2)
    expect(await store.loadAncestorChain(3)).toBe('hidden')
    expect(calls('/persons/2')).toBe(1)
    store.reset()
    db.set(2, P(2, 1))
    expect(await store.loadAncestorChain(3)).toBe('root')
    expect(calls('/persons/2')).toBe(2)
  })

  it('a chain load in flight during the reset does not add its records afterwards', async () => {
    const slow = deferred()
    overrides.set('/persons/2', () => slow.promise)
    const loading = store.loadAncestorChain(3)
    await Promise.resolve()
    store.reset()
    slow.resolve({ data: { ...db.get(2) } })
    await loading
    expect(store.persons).toEqual([])
  })

  it('a 404 in flight during the reset is not remembered as hidden', async () => {
    let reject
    overrides.set('/persons/2', () => new Promise((_, rej) => (reject = rej)))
    const loading = store.loadAncestorChain(3)
    await new Promise((r) => setTimeout(r))
    store.reset()
    reject(notFound())
    await loading
    overrides.delete('/persons/2')
    expect(await store.loadAncestorChain(3)).toBe('root')
  })

  it('children, roots and focus loads in flight during the reset do not repopulate', async () => {
    const kids = deferred()
    const roots = deferred()
    overrides.set('/persons/1/children', () => kids.promise)
    overrides.set('/tree/roots', () => roots.promise)
    const a = store.fetchNodeChildren(1)
    const b = store.fetchRoots()
    const c = store.loadFocus(3)
    await new Promise((r) => setTimeout(r))
    store.reset()
    kids.resolve({ data: [{ ...db.get(2) }] })
    roots.resolve({ data: [{ ...db.get(1) }] })
    await Promise.allSettled([a, b, c])
    expect(store.persons).toEqual([])
    expect(store.loadedParentIds.size).toBe(0)
    expect(store.loadingNodeIds.size).toBe(0)
    expect(store.loading).toBe(false)
  })

  it('a search in flight during the reset is dropped', async () => {
    const slow = deferred()
    overrides.set('/persons/search?q=N1', () => slow.promise)
    const s = store.searchPersons('N1')
    store.reset()
    slow.resolve({ data: [{ ...db.get(1) }] })
    expect(await s).toBeNull()
    expect(store.searchResults).toEqual([])
  })
})

describe('tree store follows the signed-in user', () => {
  it('logout resets the store', async () => {
    await auth.login('u@x.kz', 'pw')
    await store.loadAncestorChain(3)
    expect(store.persons).toHaveLength(3)
    auth.logout()
    expect(store.persons).toEqual([])
  })

  it('login resets the store (a hidden ancestor is requested again)', async () => {
    db.delete(2)
    expect(await store.loadAncestorChain(3)).toBe('hidden')
    db.set(2, P(2, 1))
    await auth.login('u@x.kz', 'pw')
    expect(store.persons).toEqual([])
    expect(await store.loadAncestorChain(3)).toBe('root')
    expect(calls('/persons/2')).toBe(2)
  })

  it('deleting the account resets the store', async () => {
    await auth.login('u@x.kz', 'pw')
    await store.loadAncestorChain(3)
    await auth.deleteAccount()
    expect(store.persons).toEqual([])
  })

  it('a failed user fetch (logout) resets the store', async () => {
    await auth.login('u@x.kz', 'pw')
    await store.loadAncestorChain(3)
    overrides.set('/auth/me', async () => {
      throw Object.assign(new Error('401'), { response: { status: 401 } })
    })
    await auth.fetchUser()
    expect(auth.isAuthenticated).toBe(false)
    expect(store.persons).toEqual([])
  })

  it('the auth store created first still resets the tree store', async () => {
    setActivePinia(createPinia())
    const a = useAuthStore()
    await a.login('u@x.kz', 'pw')
    const s = useTreeStore()
    await s.loadAncestorChain(3)
    a.logout()
    expect(s.persons).toEqual([])
  })
})
