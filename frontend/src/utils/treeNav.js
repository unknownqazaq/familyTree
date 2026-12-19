/**
 * treeNav.js — navigation constants and helpers for the tree page.
 */

/** Height of the selected-person sheet on phones (px); the canvas fit avoids it. */
export const SHEET_H = 168

/**
 * Where to go after deleting `person`: its parent, or the bare tree for a root.
 * @param {{ parent_id: number|null }} person
 */
export function afterDeleteRoute(person) {
  return person?.parent_id != null
    ? { name: 'tree-person', params: { id: person.parent_id } }
    : { name: 'tree' }
}
