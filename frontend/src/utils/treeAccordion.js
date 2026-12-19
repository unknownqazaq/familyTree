/**
 * treeAccordion.js
 *
 * Pure "accordion" visibility model: only the roots, the path to the selected
 * person and the children of every path node are visible.
 */

/**
 * Path from the root to `selectedId` (inclusive). Stops at a missing parent or
 * a cycle; the path then starts at the last ancestor found.
 * @param {number|null} selectedId
 * @param {Map} personById
 * @returns {number[]}
 */
export function buildPathIds(selectedId, personById) {
  if (selectedId == null || !personById.has(selectedId)) return []
  const path = []
  const visited = new Set()
  let current = personById.get(selectedId)
  while (current && !visited.has(current.id)) {
    visited.add(current.id)
    path.unshift(current.id)
    current = current.parent_id == null ? null : personById.get(current.parent_id)
  }
  return path
}

/**
 * @typedef {Object} VisibleNode
 * @property {number|'collapsed'} id
 * @property {string} label
 * @property {number} depth
 * @property {number|'collapsed'|null} parentId
 * @property {'selected'|'path'|'branch'|'leaf'|'collapsed'} kind
 * @property {number|null} childCount  children count if loaded, else null
 * @property {boolean} hasChildren
 * @property {object|null} person
 * @property {number[]} [collapsedIds]
 */

/**
 * @returns {{ pathIds: number[], nodes: VisibleNode[] }}
 */
export function computeVisibleNodes({
  personById,
  childrenByParentId,
  rootIds,
  loadedParentIds,
  selectedId,
  collapseBeforeDepth = 0,
}) {
  const pathIds = buildPathIds(selectedId, personById)
  const pathSet = new Set(pathIds)
  const hasSelection = pathIds.length > 0
  const rootSet = new Set(rootIds)
  const isOpen = (id) => (hasSelection ? pathSet.has(id) : rootSet.has(id))

  const nodes = []
  const seen = new Set()

  function visit(id, depth, parentId) {
    const person = personById.get(id)
    if (!person || seen.has(id)) return
    seen.add(id)

    const childIds = (childrenByParentId.get(id) || []).filter((c) => personById.has(c))
    const hasChildren = person.has_children === true || childIds.length > 0
    let kind = 'leaf'
    if (id === selectedId && hasSelection) kind = 'selected'
    else if (pathSet.has(id)) kind = 'path'
    else if (hasChildren) kind = 'branch'

    nodes.push({
      id,
      label: person.name,
      depth,
      parentId,
      kind,
      childCount: loadedParentIds.has(id) ? childIds.length : null,
      hasChildren,
      person,
    })

    if (isOpen(id)) childIds.forEach((c) => visit(c, depth + 1, id))
  }

  rootIds.forEach((id) => visit(id, 0, null))

  const k = collapseBeforeDepth
  if (k > 0 && k < pathIds.length) {
    const collapsedIds = pathIds.slice(0, k)
    const names = collapsedIds.map((id) => personById.get(id).name)
    const label = k === 1 ? names[0] : `${names[0]} › … › ${names[k - 1]}`
    const kept = nodes
      .filter((n) => n.depth >= k)
      .map((n) => (n.depth === k ? { ...n, parentId: 'collapsed' } : n))
    return {
      pathIds,
      nodes: [
        {
          id: 'collapsed',
          label,
          depth: k - 1,
          parentId: null,
          kind: 'collapsed',
          childCount: null,
          hasChildren: true,
          person: null,
          collapsedIds,
        },
        ...kept,
      ],
    }
  }

  return { pathIds, nodes }
}
