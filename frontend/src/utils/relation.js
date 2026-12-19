/**
 * relation.js
 *
 * Pure helper: common ancestor and generation table for two lineage lines
 * (each running root → person).
 */

/**
 * @typedef {{ id: number, name?: string }} Person
 * @typedef {{ gen: number, a: Person|null, b: Person|null }} RelationRow
 * @typedef {{ kind: 'same' }
 *   | { kind: 'none' }
 *   | { kind: 'ancestor', ancestor: 'a'|'b', distance: number, rows: RelationRow[] }
 *   | { kind: 'common', lca: Person, lcaGen: number, downA: number, downB: number, rows: RelationRow[] }} Relation
 */

/**
 * @param {Person[]} lineA
 * @param {Person[]} lineB
 * @returns {Relation}
 */
export function computeRelation(lineA, lineB) {
  if (!lineA.length || !lineB.length) return { kind: 'none' }
  if (lineA[0].id !== lineB[0].id) return { kind: 'none' }
  const lastA = lineA[lineA.length - 1]
  const lastB = lineB[lineB.length - 1]
  if (lastA.id === lastB.id) return { kind: 'same' }

  let i = 0
  const min = Math.min(lineA.length, lineB.length)
  while (i + 1 < min && lineA[i + 1].id === lineB[i + 1].id) i++

  if (i === lineA.length - 1 || i === lineB.length - 1) {
    const aIsAncestor = i === lineA.length - 1
    const anc = aIsAncestor ? lineA[i] : lineB[i]
    const longer = aIsAncestor ? lineB : lineA
    const rows = [{ gen: i + 1, a: anc, b: anc }]
    for (let g = i + 2; g <= longer.length; g++) {
      const p = longer[g - 1]
      rows.push({ gen: g, a: aIsAncestor ? null : p, b: aIsAncestor ? p : null })
    }
    return {
      kind: 'ancestor',
      ancestor: aIsAncestor ? 'a' : 'b',
      distance: longer.length - (i + 1),
      rows,
    }
  }

  const rows = []
  const maxLen = Math.max(lineA.length, lineB.length)
  for (let g = i + 2; g <= maxLen; g++) {
    rows.push({ gen: g, a: lineA[g - 1] ?? null, b: lineB[g - 1] ?? null })
  }
  return {
    kind: 'common',
    lca: lineA[i],
    lcaGen: i + 1,
    downA: lineA.length - 1 - i,
    downB: lineB.length - 1 - i,
    rows,
  }
}
