import { describe, expect, it } from 'vitest'
import { compactCrumbs } from '../utils/crumbs.js'

const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, label: String(i + 1) }))
const labels = (a) => a.map((c) => (c.gap ? '…' : c.label))

describe('compactCrumbs', () => {
  it('keeps short paths whole', () => {
    const out = compactCrumbs(mk(6))
    expect(out).toHaveLength(6)
    expect(out.some((c) => c.gap)).toBe(false)
  })
  it('folds long paths to head 3, gap, tail 2', () => {
    expect(labels(compactCrumbs(mk(10)))).toEqual(['1', '2', '3', '…', '9', '10'])
  })
  it('pins the boundary: 7 folds, 6 stays whole, 0 is empty', () => {
    expect(compactCrumbs(mk(7)).some((c) => c.gap)).toBe(true)
    expect(compactCrumbs(mk(6)).some((c) => c.gap)).toBe(false)
    expect(compactCrumbs([])).toEqual([])
  })
  it('reports how many items the gap hides', () => {
    expect(compactCrumbs(mk(10)).find((c) => c.gap).hidden).toBe(5)
    expect(compactCrumbs(mk(7)).find((c) => c.gap).hidden).toBe(2)
    expect(compactCrumbs(mk(12), 1, 2).find((c) => c.gap).hidden).toBe(9)
  })
  it('folds to head 1, tail 2 for the phone (4 stays whole, 5 folds)', () => {
    expect(labels(compactCrumbs(mk(12), 1, 2))).toEqual(['1', '…', '11', '12'])
    expect(compactCrumbs(mk(4), 1, 2).some((c) => c.gap)).toBe(false)
    expect(compactCrumbs(mk(5), 1, 2).find((c) => c.gap).hidden).toBe(2)
  })
})
