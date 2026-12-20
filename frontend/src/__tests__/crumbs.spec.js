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
})
