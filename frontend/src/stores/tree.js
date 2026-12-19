import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '../api'
import { buildPersonById } from '../utils/treeUtils'
import { buildPathIds } from '../utils/treeAccordion'

export const useTreeStore = defineStore('tree', () => {
  const persons = ref([])
  const pathResult = ref(null)
  const searchResults = ref([])
  const loading = ref(false)
  const error = ref(null)

  // Lazy-loading state: tracks which parent IDs have had children fetched
  const loadedParentIds = ref(new Set())
  const loadingNodeIds = ref(new Set())

  /**
   * Load only root nodes (parent_id = null).
   * Children are fetched lazily on expand via fetchNodeChildren().
   */
  async function fetchRoots() {
    loading.value = true
    error.value = null
    try {
      const { data } = await api.get('/tree/roots')
      persons.value = Array.isArray(data) ? data : []
      // Reset loaded state so children are fetched lazily on expand
      loadedParentIds.value = new Set()
    } catch (e) {
      error.value = e.response?.data?.error || 'Failed to load tree'
    } finally {
      loading.value = false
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
    loading.value = true
    error.value = null
    try {
      const { data } = await api.get('/tree')
      persons.value = Array.isArray(data) ? data : []
      // Mark all persons with children as "loaded" so lazy-fetch isn't triggered
      const parentIds = new Set()
      persons.value.forEach((p) => {
        if (p.parent_id != null) parentIds.add(p.parent_id)
      })
      loadedParentIds.value = parentIds
    } catch (e) {
      error.value = e.response?.data?.error || 'Failed to load tree'
    } finally {
      loading.value = false
    }
  }

  /**
   * Lazy-load children for a specific node.
   * Merges new children into the persons array and marks the parent as loaded.
   */
  async function fetchNodeChildren(parentId) {
    if (loadedParentIds.value.has(parentId)) return
    const next = new Set(loadingNodeIds.value)
    next.add(parentId)
    loadingNodeIds.value = next
    try {
      const { data } = await api.get(`/persons/${parentId}/children`)
      const children = Array.isArray(data) ? data : []
      if (children.length > 0) {
        const existingIds = new Set(persons.value.map((p) => p.id))
        const newPersons = children.filter((p) => !existingIds.has(p.id))
        if (newPersons.length > 0) {
          persons.value = [...persons.value, ...newPersons]
        }
      }
      loadedParentIds.value = new Set([...loadedParentIds.value, parentId])
    } finally {
      const rm = new Set(loadingNodeIds.value)
      rm.delete(parentId)
      loadingNodeIds.value = rm
    }
  }

  function isNodeLoading(nodeId) {
    return loadingNodeIds.value.has(nodeId)
  }

  async function fetchPerson(id) {
    loading.value = true
    error.value = null
    try {
      const { data } = await api.get(`/persons/${id}`)
      return data
    } catch (e) {
      error.value = e.response?.data?.error || 'Failed to load person'
      return null
    } finally {
      loading.value = false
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

  async function deletePerson(id) {
    await api.delete(`/persons/${id}`)
  }

  // Ids whose fetch failed while walking up a chain: 'hidden' (404) or 'error'.
  const chainEndStatus = new Map()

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
   */
  async function fetchChainFrom(startId, personId) {
    const existingIds = new Set(persons.value.map((p) => p.id))
    const toAdd = []
    let currentId = startId

    while (currentId != null && !existingIds.has(currentId)) {
      if (currentId !== personId && chainEndStatus.get(currentId) === 'hidden') break
      try {
        const { data } = await api.get(`/persons/${currentId}`)
        if (!data) {
          chainEndStatus.set(currentId, 'error')
          break
        }
        chainEndStatus.delete(currentId)
        toAdd.push(data)
        existingIds.add(data.id)
        currentId = data.parent_id
      } catch (e) {
        chainEndStatus.set(currentId, e?.response?.status === 404 ? 'hidden' : 'error')
        break
      }
    }

    if (toAdd.length > 0) {
      // Re-check after awaits: a concurrent load may have added some of them.
      const current = new Set(persons.value.map((p) => p.id))
      const fresh = toAdd.filter((p) => !current.has(p.id))
      if (fresh.length > 0) persons.value = [...persons.value, ...fresh]
    }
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
    const attempted = new Set()
    for (;;) {
      const missing = firstMissingId(personId)
      if (missing == null || attempted.has(missing)) break
      if (missing !== personId && chainEndStatus.get(missing) === 'hidden') break
      attempted.add(missing)
      await fetchChainFrom(missing, personId)
    }
    return chainStatusFromStore(personId)
  }

  /**
   * Load a person, their ancestors, and the children of every node on the path.
   * Returns the person object from the store, or null if it can't be loaded.
   * A failing children request doesn't affect the others.
   */
  async function loadFocus(personId) {
    await loadAncestorChain(personId)
    if (!persons.value.some((p) => p.id === personId)) return null
    const pathIds = buildPathIds(personId, buildPersonById(persons.value))
    await Promise.allSettled(pathIds.map((id) => fetchNodeChildren(id)))
    return persons.value.find((p) => p.id === personId) ?? null
  }

  /** Only the latest call's response is applied (searchSeq). */
  let searchSeq = 0
  async function searchPersons(query) {
    const mine = ++searchSeq
    if (!query || query.length < 2) {
      searchResults.value = []
      return []
    }
    let results = []
    try {
      const { data } = await api.get(`/persons/search?q=${encodeURIComponent(query)}`)
      results = Array.isArray(data) ? data : []
    } catch {
      results = []
    }
    if (mine !== searchSeq) return null
    searchResults.value = results
    return results
  }

  async function findPath(fromId, toId) {
    loading.value = true
    error.value = null
    try {
      const { data } = await api.get(`/tree/path/${fromId}/${toId}`)
      pathResult.value = data.path
      return data.path
    } catch (e) {
      error.value = e.response?.data?.error || 'Failed to find path'
      return null
    } finally {
      loading.value = false
    }
  }

  async function getChildren(personId) {
    const { data } = await api.get(`/persons/${personId}/children`)
    return data
  }

  return {
    persons,
    pathResult,
    searchResults,
    loading,
    error,
    loadingNodeIds,
    loadedParentIds,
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
    loadAncestorChain,
    loadFocus,
    searchPersons,
    findPath,
    getChildren,
  }
})
