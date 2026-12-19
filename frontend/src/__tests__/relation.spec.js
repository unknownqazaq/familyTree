import { describe, it, expect } from 'vitest'
import { computeRelation } from '../utils/relation'

const line = (...ids) => ids.map((id) => ({ id, name: `p${id}` }))

describe('computeRelation', () => {
  it('common ancestor', () => {
    const r = computeRelation(line(1, 2, 3, 5, 7), line(1, 2, 4, 6, 8, 9))
    expect(r.kind).toBe('common')
    expect(r.lca.id).toBe(2)
    expect(r.lcaGen).toBe(2)
    expect(r.downA).toBe(3)
    expect(r.downB).toBe(4)
    expect(r.rows.map((x) => x.gen)).toEqual([3, 4, 5, 6])
    expect(r.rows[3].a).toBeNull()
    expect(r.rows[3].b.id).toBe(9)
  })
  it('same person', () => {
    expect(computeRelation(line(1, 2), line(1, 2)).kind).toBe('same')
  })
  it('A is an ancestor of B', () => {
    const r = computeRelation(line(1, 2), line(1, 2, 3, 4))
    expect(r.kind).toBe('ancestor')
    expect(r.ancestor).toBe('a')
    expect(r.distance).toBe(2)
    expect(r.rows.map((x) => x.gen)).toEqual([2, 3, 4])
    expect(r.rows[0].a.id).toBe(2)
    expect(r.rows[0].b.id).toBe(2)
    expect(r.rows[1].a).toBeNull()
  })
  it('B is an ancestor of A', () => {
    const r = computeRelation(line(1, 2, 3, 4), line(1, 2))
    expect(r.kind).toBe('ancestor')
    expect(r.ancestor).toBe('b')
    expect(r.distance).toBe(2)
    expect(r.rows[0].a.id).toBe(2)
    expect(r.rows[0].b.id).toBe(2)
    expect(r.rows[2].a.id).toBe(4)
    expect(r.rows[2].b).toBeNull()
  })
  it('different roots', () => {
    expect(computeRelation(line(1, 2), line(9, 10)).kind).toBe('none')
  })
  it('empty line', () => {
    expect(computeRelation([], line(1)).kind).toBe('none')
  })
})
