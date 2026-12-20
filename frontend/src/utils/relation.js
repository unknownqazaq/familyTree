/**
 * relation.js
 *
 * Pure helper: common ancestor and generation table for two lineage lines
 * (each running root → person).
 */
import { isWife } from './lineage'

/**
 * @typedef {{ id: number, name?: string }} Person
 * @typedef {{ gen: number, a: Person|null, b: Person|null }} RelationRow
 * @typedef {{ kind: 'same' }
 *   | { kind: 'none' }
 *   | { kind: 'ancestor', ancestor: 'a'|'b', distance: number, rows: RelationRow[] }
 *   | { kind: 'common', lca: Person, lcaGen: number, downA: number, downB: number,
 *       lcaMother: Person|null, sameMother: boolean|null, rows: RelationRow[] }} Relation
 */

/** Drop wives; remember each son's mother (the wife right before him). */
function stripWives(line) {
  const out = []
  const mothers = new Map()
  line.forEach((p, i) => {
    if (isWife(p)) return
    out.push(p)
    if (i > 0 && isWife(line[i - 1])) mothers.set(p.id, line[i - 1])
  })
  return { line: out, mothers, endsWithWife: isWife(line[line.length - 1]) }
}

/**
 * Wives are not generations: they are stripped before computing. A wife as
 * A or B is computed from her husband (`aIsWife`/`bIsWife`). Rows carry
 * `aMother`/`bMother`; `common` carries `lcaMother` and `sameMother`
 * (true/false when both mothers right under the common ancestor are known,
 * null otherwise).
 * @param {Person[]} lineA
 * @param {Person[]} lineB
 * @returns {Relation}
 */
export function computeRelation(origA, origB) {
  const sa = stripWives(origA)
  const sb = stripWives(origB)
  const flags = { aIsWife: sa.endsWithWife, bIsWife: sb.endsWithWife }
  const r = computeStripped(sa.line, sb.line, sa.mothers, sb.mothers)
  return { ...r, ...flags }
}

function computeStripped(lineA, lineB, mA, mB) {
  const ma = (p) => (p ? (mA.get(p.id) ?? null) : null)
  const mb = (p) => (p ? (mB.get(p.id) ?? null) : null)
  const row = (gen, a, b) => ({ gen, a, b, aMother: ma(a), bMother: mb(b) })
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
    const rows = [row(i + 1, anc, anc)]
    for (let g = i + 2; g <= longer.length; g++) {
      const p = longer[g - 1]
      rows.push(row(g, aIsAncestor ? null : p, aIsAncestor ? p : null))
    }
    return {
      kind: 'ancestor',
      ancestor: aIsAncestor ? 'a' : 'b',
      distance: longer.length - (i + 1),
      rows,
    }
  }

  // The mothers (wives) right under the common ancestor, if known.
  const motherA = ma(lineA[i + 1])
  const motherB = mb(lineB[i + 1])
  const sameMother = motherA && motherB ? motherA.id === motherB.id : null
  const rows = []
  const maxLen = Math.max(lineA.length, lineB.length)
  for (let g = i + 2; g <= maxLen; g++) {
    rows.push(row(g, lineA[g - 1] ?? null, lineB[g - 1] ?? null))
  }
  return {
    kind: 'common',
    lca: lineA[i],
    lcaGen: i + 1,
    lcaMother: sameMother ? motherA : null,
    sameMother,
    downA: lineA.length - 1 - i,
    downB: lineB.length - 1 - i,
    rows,
  }
}
