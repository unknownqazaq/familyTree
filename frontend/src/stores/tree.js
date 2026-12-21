import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import api from '../api'
import { useAuthStore } from './auth'
import { buildPersonById } from '../utils/treeUtils'
import { buildPathIds } from '../utils/treeAccordion'
import { isWife } from '../utils/lineage'

export const useTreeStore = defineStore('tree', () => {
  const persons = ref([])
  const loading = ref(false)
  const error = ref(null)

  // Lazy-loading state: tracks which parent IDs have had children fetched
  const loadedParentIds = ref(new Set())
  const loadingNodeIds = ref(new Set())

  /**
   * Bumped by reset(). Every async loader notes it before its request and
   * drops its answer when it changed meanwhile, so a load started for the
   * previous user never writes into the store afterwards. Pages watch it to
   * reload what they show.
   */
  const epoch = ref(0)
  const stale = (mine) => mine !== epoch.value

  /**
   * Load only root nodes (parent_id = null).
   * Children are fetched lazily on expand via fetchNodeChildren().
   */
  async function fetchRoots() {
    const mine = epoch.value
    loading.value = true
    error.value = null
    try {
      const { data } = await api.get('/tree/roots')
      if (stale(mine)) return
      persons.value = Array.isArray(data) ? data : []
      // Reset loaded state so children are fetched lazily on expand
      loadedParentIds.value = new Set()
    } catch (e) {
      if (stale(mine)) return
      error.value = e.response?.data?.error || 'Failed to load tree'
    } finally {
      if (!stale(mine)) loading.value = false
    }
  }

  /** Add a newly created person optimistically and invalidate its parent's loaded cache. */
  function addPersonToStore(person) {
    if (!person || persons.value.some((p) => p.id === person.id)) return
    let updated = [...persons.value, person]
    if (person.parent_id != null) {
      const next = new Set(loadedParentIds.value)
      next.delete(person.parent_id)
      loadedParentIds.value = next
      // Mark the parent as having children so the expand button appears immediately
      updated = updated.map((p) =>
        p.id === person.parent_id ? { ...p, has_children: true } : p,
      )
    }
    persons.value = updated
  }

  /** Replace a person in-place after an update, preserving has_children. */
  function updatePersonInStore(updated) {
    if (!updated) return
    persons.value = persons.value.map((p) =>
      p.id === updated.id ? { ...p, ...updated, has_children: p.has_children } : p,
    )
  }

  /**
   * Drop a deleted person. Mirrors the backend's ON DELETE SET NULL: the direct
   * children become roots (parent_id = null) and keep their loaded subtrees.
   */
  function removePersonFromStore(id) {
    const removed = persons.value.find((p) => p.id === id)
    if (!removed) return
    const parentId = removed.parent_id
    const remaining = persons.value
      .filter((p) => p.id !== id)
      .map((p) => (p.parent_id === id ? { ...p, parent_id: null } : p))
    // A parent whose children are all loaded knows it has none left.
    const parentEmpty =
      parentId != null && loadedParentIds.value.has(parentId) && !remaining.some((p) => p.parent_id === parentId)
    persons.value = parentEmpty
      ? remaining.map((p) => (p.id === parentId ? { ...p, has_children: false } : p))
      : remaining
    const next = new Set(loadedParentIds.value)
    next.delete(id)
    loadedParentIds.value = next
  }

  async function fetchFullTree() {
    const mine = epoch.value
    loading.value = true
    error.value = null
    try {
      const { data } = await api.get('/tree')
      if (stale(mine)) return
      persons.value = Array.isArray(data) ? data : []
      // Mark all persons with children as "loaded" so lazy-fetch isn't triggered
      const parentIds = new Set()
      persons.value.forEach((p) => {
        if (p.parent_id != null) parentIds.add(p.parent_id)
      })
      loadedParentIds.value = parentIds
    } catch (e) {
      if (stale(mine)) return
      error.value = e.response?.data?.error || 'Failed to load tree'
    } finally {
      if (!stale(mine)) loading.value = false
    }
  }

  /** parentId → the children load in flight, so concurrent callers share one request. */
  const inflightChildren = new Map()

  /**
   * Lazy-load children for a specific node.
   * Merges new children into the persons array and marks the parent as loaded.
   * A wife among them (branch mother) has her own children loaded too, since
   * her sons are shown in her husband's column. One load per node: a loaded
   * node is skipped and a load in flight is shared. Rejects if any of these
   * requests failed (what loaded is kept).
   */
  function fetchNodeChildren(parentId) {
    if (loadedParentIds.value.has(parentId)) return Promise.resolve()
    const running = inflightChildren.get(parentId)
    if (running) return running
    const load = loadNodeChildren(parentId).finally(() => {
      if (inflightChildren.get(parentId) === load) inflightChildren.delete(parentId)
    })
    inflightChildren.set(parentId, load)
    return load
  }

  async function loadNodeChildren(parentId) {
    const mine = epoch.value
    const next = new Set(loadingNodeIds.value)
    next.add(parentId)
    loadingNodeIds.value = next
    let wifeIds = []
    try {
      const { data } = await api.get(`/persons/${parentId}/children`)
      if (stale(mine)) return
      const children = Array.isArray(data) ? data : []
      if (children.length > 0) {
        const existingIds = new Set(persons.value.map((p) => p.id))
        const newPersons = children.filter((p) => !existingIds.has(p.id))
        if (newPersons.length > 0) {
          persons.value = [...persons.value, ...newPersons]
        }
      }
      loadedParentIds.value = new Set([...loadedParentIds.value, parentId])
      wifeIds = children.filter((c) => isWife(c) && c.has_children).map((c) => c.id)
    } finally {
      // After a reset the set is a new one without parentId.
      const rm = new Set(loadingNodeIds.value)
      rm.delete(parentId)
      loadingNodeIds.value = rm
    }
    if (!wifeIds.length || stale(mine)) return
    const results = await Promise.allSettled(wifeIds.map((id) => fetchNodeChildren(id)))
    const failed = results.find((r) => r.status === 'rejected')
    if (failed && !stale(mine)) throw failed.reason
  }

  function isNodeLoading(nodeId) {
    return loadingNodeIds.value.has(nodeId)
  }

  async function fetchPerson(id) {
    const mine = epoch.value
    loading.value = true
    error.value = null
    try {
      const { data } = await api.get(`/persons/${id}`)
      return data
    } catch (e) {
      if (!stale(mine)) error.value = e.response?.data?.error || 'Failed to load person'
      return null
    } finally {
      if (!stale(mine)) loading.value = false
    }
  }

  /**
   * Like fetchPerson, but tells «not found or hidden» (404) apart from other
   * failures, and leaves the shared loading/error state alone.
   * @returns {Promise<{ status: 'ok'|'notFound'|'error', person: object|null }>}
   */
  async function fetchPersonResult(id) {
    try {
      const { data } = await api.get(`/persons/${id}`)
      return data ? { status: 'ok', person: data } : { status: 'error', person: null }
    } catch (e) {
      return { status: e?.response?.status === 404 ? 'notFound' : 'error', person: null }
    }
  }

  async function createPerson(personData) {
    const { data } = await api.post('/persons', personData)
    return data
  }

  async function updatePerson(id, personData) {
    const { data } = await api.put(`/persons/${id}`, personData)
    return data
  }

  /** Resolves to true when a moderator is to decide and nothing is deleted yet. */
  async function deletePerson(id) {
    const { status } = await api.delete(`/persons/${id}`)
    return status === 202
  }

  async function cancelDeletion(id) {
    await api.delete(`/persons/${id}/deletion`)
  }

  // Ids whose fetch failed while walking up a chain: 'hidden' (404) or 'error'.
  // Per user: reset() clears it.
  const chainEndStatus = new Map()

  /** GET /persons/:id refuses a record that is gone (404) or not for this caller (403). */
  const hiddenStatus = (status) => status === 404 || status === 403

  /** Walk parent_id through the store: 'root', or how the chain was cut. */
  function chainStatusFromStore(personId) {
    const byId = new Map(persons.value.map((p) => [p.id, p]))
    const seen = new Set()
    let id = personId
    while (id != null) {
      const p = byId.get(id)
      if (!p) return chainEndStatus.get(id) ?? 'error'
      if (seen.has(id)) return 'error'
      seen.add(id)
      id = p.parent_id
    }
    return 'root'
  }

  /** First id on the chain from personId that is not in the store; null at a root or a cycle. */
  function firstMissingId(personId) {
    const byId = new Map(persons.value.map((p) => [p.id, p]))
    const seen = new Set()
    let id = personId
    while (id != null) {
      const p = byId.get(id)
      if (!p) return id
      if (seen.has(id)) return null
      seen.add(id)
      id = p.parent_id
    }
    return null
  }

  /**
   * Fetch upwards from startId until an id already in the store, a failure,
   * or an ancestor known to be hidden. Fetched records are added to the store.
   * One request (GET /persons/:id/ancestors) brings the whole chain: one per
   * generation took seconds on a phone for a person deep in the tree. Where
   * the server's chain ends early, `stop` carries the status GET /persons/:id
   * would have given for that ancestor: 404 (gone) and 403 (not for this
   * caller) are 'hidden', anything else an error to retry. Resolves to the id
   * the server reported, so the caller does not ask about it again.
   */
  async function fetchChainFrom(startId, personId) {
    const mine = epoch.value
    let data
    try {
      ;({ data } = await api.get(`/persons/${startId}/ancestors`))
    } catch (e) {
      if (stale(mine)) return
      chainEndStatus.set(startId, hiddenStatus(e?.response?.status) ? 'hidden' : 'error')
      return startId
    }
    if (stale(mine)) return

    const existingIds = new Set(persons.value.map((p) => p.id))
    const knownHidden = (id) => id !== personId && chainEndStatus.get(id) === 'hidden'
    const toAdd = []
    let next = startId
    for (const p of Array.isArray(data?.persons) ? data.persons : []) {
      if (next == null || existingIds.has(next) || knownHidden(next)) break
      if (p?.id !== next) break // not the chain asked for: what is missing stays missing
      chainEndStatus.delete(next)
      toAdd.push(p)
      existingIds.add(p.id)
      next = p.parent_id
    }
    if (next != null && !existingIds.has(next) && !knownHidden(next)) {
      const stop = data?.stop
      if (stop?.id === next) chainEndStatus.set(next, hiddenStatus(stop.status) ? 'hidden' : 'error')
      else if (toAdd.length === 0) chainEndStatus.set(next, 'error')
    }
    const answered = data?.stop?.id ?? null

    if (toAdd.length > 0) {
      // Re-check after awaits: a concurrent load may have added some of them.
      const current = new Set(persons.value.map((p) => p.id))
      const fresh = toAdd.filter((p) => !current.has(p.id))
      if (fresh.length > 0) persons.value = [...persons.value, ...fresh]
    }
    return answered
  }

  /**
   * Ensure a person and all their ancestors are loaded in the store.
   * Resumes from wherever the chain is cut (the person, or an ancestor whose
   * earlier fetch failed), so calling it again retries a network error. An
   * ancestor known to be hidden (404) is not requested again; the person
   * itself always is.
   * Resolves to how the chain ended: 'root' | 'hidden' (404) | 'error'.
   * Whatever was loaded is kept in every case.
   */
  async function loadAncestorChain(personId) {
    const mine = epoch.value
    const attempted = new Set()
    while (!stale(mine)) {
      const missing = firstMissingId(personId)
      if (missing == null || attempted.has(missing)) break
      if (missing !== personId && chainEndStatus.get(missing) === 'hidden') break
      attempted.add(missing)
      const answered = await fetchChainFrom(missing, personId)
      if (answered != null) attempted.add(answered)
    }
    return chainStatusFromStore(personId)
  }

  /**
   * Load a person, their ancestors, and the children of every node on the path.
   * Returns the person object from the store, or null if it can't be loaded.
   * A failing children request doesn't affect the others.
   */
  async function loadFocus(personId) {
    const mine = epoch.value
    await loadAncestorChain(personId)
    if (stale(mine)) return null
    if (!persons.value.some((p) => p.id === personId)) return null
    const pathIds = buildPathIds(personId, buildPersonById(persons.value))
    await Promise.allSettled(pathIds.map((id) => fetchNodeChildren(id)))
    if (stale(mine)) return null
    return persons.value.find((p) => p.id === personId) ?? null
  }

  /** Per person: the latest loadDescendantCount call, whose answer alone is applied. */
  const descendantSeq = new Map()
  /** Per parent: the latest refreshChildren call, whose answer alone is applied. */
  const childrenSeq = new Map()

  /**
   * Re-read GET /persons/:id for the selected person to get descendants_count
   * (the lists the tree is built from don't carry it) and merge just that
   * field into the cached record: nothing else in the cache is touched. An
   * answer for a reset store, or for a record no longer cached, is dropped; a
   * failure or an old backend (no field) leaves the record as it was.
   */
  async function loadDescendantCount(personId) {
    const mine = epoch.value
    const seq = (descendantSeq.get(personId) || 0) + 1
    descendantSeq.set(personId, seq)
    let data
    try {
      ;({ data } = await api.get(`/persons/${personId}`))
    } catch {
      return
    }
    if (stale(mine) || descendantSeq.get(personId) !== seq) return // reset, or a newer call for this id
    if (typeof data?.descendants_count !== 'number') return
    const i = persons.value.findIndex((p) => p.id === personId)
    if (i < 0) return
    const next = persons.value.slice()
    next[i] = { ...next[i], descendants_count: data.descendants_count }
    persons.value = next
  }

  /**
   * Read the children of these parents again after a save: the renamed and the
   * moved are updated in place and keep what is loaded under them, the new are
   * added, whoever is gone leaves with everyone below; one who has no parent
   * now stays as a root. Parents who are not in the store are left alone. Of
   * two calls for one parent only the later counts. Rejects when a request
   * failed: those parents count as not loaded.
   */
  async function refreshChildren(parentIds) {
    const mine = epoch.value
    const ids = [...new Set(parentIds)]
    const seqs = ids.map((id) => {
      const seq = (childrenSeq.get(id) || 0) + 1
      childrenSeq.set(id, seq)
      return seq
    })
    const answers = await Promise.allSettled(ids.map((id) => api.get(`/persons/${id}/children`)))
    if (stale(mine)) return
    const lists = new Map()
    const failed = []
    answers.forEach(({ status, value, reason }, i) => {
      if (childrenSeq.get(ids[i]) !== seqs[i]) return // a newer call has this parent
      if (status === 'fulfilled') lists.set(ids[i], Array.isArray(value.data) ? value.data : [])
      else failed.push({ id: ids[i], reason })
    })
    // Who left a list and is in none: deleted, gone elsewhere, or now a root.
    const listed = new Set([...lists.values()].flat().map((c) => c.id))
    const left = persons.value.filter((p) => lists.has(p.parent_id) && !listed.has(p.id))
    const now = await Promise.allSettled(left.map((p) => api.get(`/persons/${p.id}`)))
    if (stale(mine)) return
    const roots = new Map()
    now.forEach(({ status, value }, i) => {
      if (status === 'fulfilled' && value.data?.id === left[i].id && value.data.parent_id == null) roots.set(left[i].id, value.data)
    })
    for (const [id, seq] of ids.map((id, i) => [id, seqs[i]])) {
      if (childrenSeq.get(id) !== seq) lists.delete(id) // a newer call came meanwhile
    }
    applyChildren(lists, new Set(failed.map((f) => f.id)), roots)
    // As in loadNodeChildren: her sons are shown in her husband's column.
    const wifeIds = [...lists.values()].flat().filter((c) => isWife(c) && c.has_children && persons.value.some((p) => p.id === c.id)).map((c) => c.id)
    const wives = await Promise.allSettled(wifeIds.map((id) => fetchNodeChildren(id)))
    const reason = failed[0]?.reason ?? wives.find((r) => r.status === 'rejected')?.reason
    if (reason && !stale(mine)) throw reason
  }

  /**
   * @param {Map<number, object[]>} lists  children by parent, as the server has them now
   * @param {Map<number, object>} roots  those who left a list to have no parent
   */
  function applyChildren(lists, failedIds, roots) {
    const known = new Map(persons.value.map((p) => [p.id, p]))
    const placed = new Set()
    const applied = new Set()
    for (const [id, p] of roots) {
      if (!known.has(id)) continue
      const { name, gender, status, access } = p
      known.set(id, { ...known.get(id), name, gender, status, access, parent_id: null })
      placed.add(id)
    }
    // A parent may come with the list of another one: a new wife with her children.
    for (let before = -1; applied.size !== before; ) {
      before = applied.size
      for (const [id, list] of lists) {
        if (applied.has(id) || !known.has(id)) continue
        applied.add(id)
        for (const c of list) {
          known.set(c.id, { ...known.get(c.id), ...c })
          placed.add(c.id)
        }
      }
    }
    const gone = new Set()
    for (let before = -1; gone.size !== before; ) {
      before = gone.size
      for (const p of known.values()) {
        if (gone.has(p.parent_id) || (applied.has(p.parent_id) && !placed.has(p.id))) gone.add(p.id)
      }
    }
    persons.value = [...known.values()]
      .filter((p) => !gone.has(p.id))
      .map((p) => {
        if (!applied.has(p.id)) return p
        const hasChildren = lists.get(p.id).length > 0
        // Its other values count the sons of the wives as well: those stay.
        return { ...p, has_children: hasChildren, ...(!hasChildren && p.children_count ? { children_count: 0 } : {}) }
      })
    loadedParentIds.value = new Set([...loadedParentIds.value, ...applied].filter((id) => !gone.has(id) && !failedIds.has(id)))
  }

  async function getChildren(personId) {
    const { data } = await api.get(`/persons/${personId}/children`)
    return data
  }

  /**
   * Save the birth order of parentId's children (ids: eldest first). On
   * success the server's answer (the visible children, in the new order, with
   * sort_order) replaces those children in `persons`, where the first of them
   * was; children not yet in the store are added only when the parent's
   * children are loaded. On failure resolves false and the store is unchanged.
   * An answer arriving after a reset (user change) is saved on the server but
   * not written here.
   * @returns {Promise<boolean>}
   */
  async function saveChildOrder(parentId, ids) {
    const mine = epoch.value
    let data
    try {
      ;({ data } = await api.put(`/persons/${parentId}/children/order`, { ids }))
    } catch {
      return false
    }
    if (!stale(mine)) applyChildOrder(parentId, Array.isArray(data) ? data : [])
    return true
  }

  function applyChildOrder(parentId, ordered) {
    const fresh = new Map(ordered.map((c) => [c.id, c]))
    const old = persons.value
    const byId = new Map(old.map((p) => [p.id, p]))
    const loaded = loadedParentIds.value.has(parentId)
    const merged = ordered
      .filter((c) => byId.has(c.id) || loaded)
      .map((c) => {
        const prev = byId.get(c.id)
        return prev ? { ...prev, ...c, has_children: c.has_children ?? prev.has_children } : c
      })
    if (!merged.length) return
    const first = old.findIndex((p) => fresh.has(p.id))
    const rest = old.filter((p) => !fresh.has(p.id))
    // Nothing before `first` is one of them, so it is the same index in `rest`.
    rest.splice(first === -1 ? rest.length : first, 0, ...merged)
    persons.value = rest
  }

  /**
   * Forget everything loaded so far. What a user may see depends on who is
   * signed in, so this runs on every login/logout (below): records, the
   * hidden/error markers of cut chains, the loaded and
   * loading children sets. Loads in flight are dropped (epoch).
   */
  function reset() {
    epoch.value++
    persons.value = []
    loadedParentIds.value = new Set()
    loadingNodeIds.value = new Set()
    inflightChildren.clear()
    chainEndStatus.clear()
    descendantSeq.clear()
    childrenSeq.clear()
    loading.value = false
    error.value = null
  }

  // The access token is set by login and cleared by every logout (the menu,
  // account deletion, a failed /auth/me, a failed token refresh). A refresh
  // keeps the same user and does not touch it. 'sync': nothing may read the
  // old user's records between the change and the reset.
  const auth = useAuthStore()
  watch(() => auth.token, reset, { flush: 'sync' })

  return {
    persons,
    loading,
    error,
    loadingNodeIds,
    loadedParentIds,
    epoch,
    reset,
    fetchRoots,
    fetchFullTree,
    fetchPerson,
    fetchPersonResult,
    fetchNodeChildren,
    isNodeLoading,
    addPersonToStore,
    updatePersonInStore,
    removePersonFromStore,
    createPerson,
    updatePerson,
    deletePerson,
    cancelDeletion,
    loadAncestorChain,
    loadFocus,
    loadDescendantCount,
    refreshChildren,
    getChildren,
    saveChildOrder,
  }
})
