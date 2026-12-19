/**
 * lineage.js
 *
 * Pure helpers for a person's line of ancestors (root → person) and its
 * collapsed display form.
 */
import { buildPathIds } from './treeAccordion'

/**
 * @typedef {{ id: number, name?: string, parent_id?: number|null }} Person
 * @typedef {{ type: 'node', person: Person, gen: number } | { type: 'gap', count: number }} LineageItem
 */

/**
 * Line from the root-most loaded ancestor down to the person (inclusive).
 * @param {number} personId
 * @param {Map<number, Person>} personById
 * @returns {Person[]} `[]` if the person is not in the map
 */
export function buildLineage(personId, personById) {
  return buildPathIds(personId, personById).map((id) => personById.get(id))
}

/**
 * Collapse a long line: first `head` nodes, one gap, last `tail` nodes.
 * `gen` is the 1-based position in the line.
 * @param {Person[]} line
 * @param {{ max?: number, head?: number, tail?: number }} [opts]
 * @returns {LineageItem[]}
 */
export function collapseLineage(line, { max = 10, head = 3, tail = 6 } = {}) {
  const node = (person, i) => ({ type: 'node', person, gen: i + 1 })
  if (line.length <= max) return line.map(node)
  return [
    ...line.slice(0, head).map(node),
    { type: 'gap', count: line.length - head - tail },
    ...line.slice(line.length - tail).map((p, i) => node(p, line.length - tail + i)),
  ]
}
