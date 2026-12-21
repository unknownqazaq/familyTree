/**
 * treeNav.js — navigation constants and helpers for the tree page.
 */

/**
 * Least height of the selected-person sheet on phones (px): one name line and
 * the buttons. The sheet grows with its content; TreePage measures it.
 */
export const SHEET_H = 116

/**
 * Where to go after deleting `person`: its parent, or the bare tree for a root.
 * @param {{ parent_id: number|null }} person
 */
export function afterDeleteRoute(person) {
  return person?.parent_id != null
    ? { name: 'tree-person', params: { id: person.parent_id } }
    : { name: 'tree' }
}

/**
 * Route param or query value → positive integer id: `null` when absent or
 * empty, `NaN` for anything else that is not a positive safe integer (an id
 * beyond Number.MAX_SAFE_INTEGER would be requested as a different number).
 * @param {unknown} raw
 * @returns {number|null}
 */
export function parseId(raw) {
  if (raw == null || raw === '') return null
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw > 0 ? raw : NaN
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return NaN
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : NaN
}
