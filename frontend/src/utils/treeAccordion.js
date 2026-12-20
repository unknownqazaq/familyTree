/**
 * treeAccordion.js
 *
 * Pure visibility model: the roots and the children of every open node
 * (`openIds`) are visible. Without `openIds` the path to the selected person
 * is open, or the roots when nothing is selected.
 */
import { isWife } from './lineage.js'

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
 * @property {number} depth  generation index: number of non-wives above
 * @property {number|'collapsed'|null} parentId  for sons of a wife: her husband
 * @property {'selected'|'path'|'branch'|'leaf'|'collapsed'|'mother'} kind
 * @property {number|null} childCount  children count: from the loaded
 *   lists when all are loaded, else the API's `children_count`, else null;
 *   for a husband, the number of sons over all his groups
 * @property {boolean} hasChildren
 * @property {boolean} [open]  its children are on screen
 * @property {object|null} person
 * @property {number} [motherId]  sons of a wife: the wife's id
 * @property {boolean} [selected]  mother nodes: the wife herself is selected
 * @property {boolean} [onPath]  mother nodes: the wife is on the selection path
 * @property {boolean} [empty]  mother nodes: no sons (loaded and none)
 * @property {number[]} [collapsedIds]
 */

/**
 * The person the tree is centred on: a selected wife (branch mother) hands the
 * selection to her husband, whose column she is shown in. A wife without a
 * loaded husband (e.g. hidden) stays selected herself.
 * @param {number|null} selectedId
 * @param {Map} personById
 * @returns {number|null}
 */
export function effectiveSelectedId(selectedId, personById) {
  const p = selectedId == null ? null : personById.get(selectedId)
  if (!p) return selectedId
  return isWife(p) && personById.has(p.parent_id) ? p.parent_id : selectedId
}

/** The API's `children_count` (visible children; a husband: sons through wives), if sent. */
const apiCount = (person) => (Number.isInteger(person?.children_count) ? person.children_count : null)

/**
 * Visible nodes in display order. A wife is not a column: under an open
 * husband she gives a `mother` label node in his sons' column (same depth),
 * followed by her sons (`parentId` = husband, `motherId` = wife). The
 * husband's direct non-wife children come first, then each wife's group, in
 * the order of `childrenByParentId`. `openIds`: the open nodes; ids inside a
 * closed branch are kept by the caller and take effect when it opens again.
 * @returns {{ pathIds: number[], nodes: VisibleNode[] }}
 */
export function computeVisibleNodes({
  personById,
  childrenByParentId,
  rootIds,
  loadedParentIds,
  selectedId,
  openIds = null,
  collapseBeforeDepth = 0,
}) {
  const focusId = effectiveSelectedId(selectedId, personById)
  const pathIds = buildPathIds(focusId, personById)
  const pathSet = new Set(pathIds)
  const hasSelection = pathIds.length > 0
  const rootSet = new Set(rootIds)
  const isOpen = (id) => {
    if (openIds) return openIds.has(id)
    return hasSelection ? pathSet.has(id) : rootSet.has(id)
  }
  const childIdsOf = (id) => (childrenByParentId.get(id) || []).filter((c) => personById.has(c))
  // A childless wife is never fetched (the store loads wives with children
  // only), so her children are known — none — without being loaded.
  const wifeLoaded = (w) => loadedParentIds.has(w) || personById.get(w)?.has_children === false

  const nodes = []
  const seen = new Set()

  function visit(id, depth, parentId, motherId) {
    const person = personById.get(id)
    if (!person || seen.has(id)) return
    seen.add(id)

    const childIds = childIdsOf(id)
    const sons = childIds.filter((c) => !isWife(personById.get(c)))
    const wives = childIds.filter((c) => isWife(personById.get(c)))
    const hasChildren = person.has_children === true || childIds.length > 0 || apiCount(person) > 0
    let kind = 'leaf'
    if (id === focusId && hasSelection) kind = 'selected'
    else if (pathSet.has(id)) kind = 'path'
    else if (hasChildren) kind = 'branch'

    // Loaded lists first: they follow optimistic adds/removes, which the
    // server's count (fetched with the person) does not.
    const allLoaded = loadedParentIds.has(id) && wives.every(wifeLoaded)
    const childCount = allLoaded
      ? sons.length + wives.reduce((n, w) => n + childIdsOf(w).length, 0)
      : apiCount(person)

    const open = isOpen(id) && childIds.length > 0
    const node = { id, label: person.name, depth, parentId, kind, childCount, hasChildren, open, person }
    if (motherId != null) node.motherId = motherId
    nodes.push(node)

    if (!open) return
    sons.forEach((c) => visit(c, depth + 1, id))
    wives.forEach((w) => {
      if (seen.has(w)) return
      seen.add(w)
      const wife = personById.get(w)
      const wifeChildIds = childIdsOf(w)
      const loaded = wifeLoaded(w)
      nodes.push({
        id: w,
        label: wife.name,
        depth: depth + 1,
        parentId: id,
        kind: 'mother',
        childCount: loaded ? wifeChildIds.length : apiCount(wife),
        hasChildren: wife.has_children === true || wifeChildIds.length > 0 || apiCount(wife) > 0,
        person: wife,
        selected: w === selectedId,
        onPath: pathSet.has(w),
        empty: wifeChildIds.length === 0 && loaded,
      })
      wifeChildIds.forEach((c) => visit(c, depth + 1, id, w))
    })
  }

  rootIds.forEach((id) => visit(id, 0, null))

  const k = collapseBeforeDepth
  const depthOf = new Map(nodes.map((n) => [n.id, n.depth]))
  const focusDepth = depthOf.get(focusId)
  if (k > 0 && focusDepth != null && k <= focusDepth) {
    const collapsedIds = pathIds.filter((id) => depthOf.get(id) < k)
    const names = collapsedIds.map((id) => personById.get(id).name)
    const label = names.length === 1 ? names[0] : `${names[0]} › … › ${names[names.length - 1]}`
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
          open: true,
          person: null,
          collapsedIds,
        },
        ...kept,
      ],
    }
  }

  return { pathIds, nodes }
}

/**
 * Depth of the shallowest open node outside the line to the selection;
 * Infinity when only the line is open. Columns above it can be folded into
 * the «Алаш › … › X» pill without losing a branch.
 * @param {VisibleNode[]} nodes
 * @returns {number}
 */
export function sideBranchDepth(nodes) {
  return nodes.reduce((min, n) => (n.open && n.kind === 'branch' ? Math.min(min, n.depth) : min), Infinity)
}
