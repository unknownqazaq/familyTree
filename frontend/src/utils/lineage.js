/**
 * lineage.js
 *
 * Pure helpers for a person's line of ancestors (root → person) and its
 * collapsed display form.
 */
import { buildPathIds } from './treeAccordion'

/**
 * @typedef {{ id: number, name?: string, parent_id?: number|null }} Person
 * @typedef {{ type: 'node', person: Person, gen: number|null } | { type: 'gap', count: number }} LineageItem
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
 * A wife is a branch mother, not a generation (колено).
 * @param {Person|null|undefined} person
 * @returns {boolean}
 */
export function isWife(person) {
  return person?.kind === 'wife'
}

/**
 * Generation number per position; `null` for wives, counting non-wives only.
 * @param {Person[]} line
 * @returns {(number|null)[]}
 */
export function generationNumbers(line) {
  let n = 0
  return line.map((p) => (isWife(p) ? null : ++n))
}

/**
 * Collapse a long line: first `head` non-wife nodes, one gap, last `tail`
 * non-wife nodes. A wife sticks to the son after her (shown or hidden with
 * him); a trailing wife sticks to the node before her. `gap.count` counts
 * hidden non-wives.
 * @param {Person[]} line
 * @param {{ max?: number, head?: number, tail?: number }} [opts]
 * @returns {LineageItem[]}
 */
export function collapseLineage(line, { max = 10, head = 3, tail = 6 } = {}) {
  const gens = generationNumbers(line)
  const node = (person, i) => ({ type: 'node', person, gen: gens[i] })
  // group into units: [wives..., non-wife]; trailing wives join the last unit
  const units = []
  let pending = []
  line.forEach((p, i) => {
    pending.push(i)
    if (!isWife(p)) {
      units.push(pending)
      pending = []
    }
  })
  if (pending.length) {
    if (units.length) units[units.length - 1].push(...pending)
    else units.push(pending)
  }
  const flat = (us) => us.flat().map((i) => node(line[i], i))
  if (units.length <= max) return flat(units)
  return [
    ...flat(units.slice(0, head)),
    { type: 'gap', count: units.length - head - tail },
    ...flat(units.slice(units.length - tail)),
  ]
}

/**
 * Name for display: «Сақаба (Шаңия)» when an alternative name is set.
 * @param {{ name?: string, alt_name?: string|null }|null|undefined} person
 * @returns {string}
 */
export function displayName(person) {
  const alt = typeof person?.alt_name === 'string' ? person.alt_name.trim() : ''
  return alt ? `${person.name} (${alt})` : (person?.name ?? '')
}
