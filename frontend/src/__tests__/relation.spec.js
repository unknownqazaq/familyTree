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

describe('computeRelation with wives', () => {
  const P = (id, kind) => ({ id, name: `p${id}`, ...(kind ? { kind } : {}) })
  // 1..5 -> 96(gen6) -> 103 wife -> 110 -> ...
  const base = [P(1), P(2), P(3), P(4), P(5), P(96)]
  const baygazy = [...base, P(103, 'wife'), P(110)]
  const barghana = [...base, P(103, 'wife'), P(111)]
  const zhantory = [...base, P(107, 'wife'), P(113)]
  const sakaba = [...baygazy, P(120), P(121), P(122), P(123), P(1012)]
  const dauyl = [...baygazy, P(130), P(131), P(132), P(133), P(134), P(610)]

  it('sons of one wife', () => {
    const r = computeRelation(baygazy, barghana)
    expect(r.kind).toBe('common')
    expect(r.lca.id).toBe(96)
    expect(r.lcaGen).toBe(6)
    expect(r.lcaMother.id).toBe(103)
  })
  it('sons of different wives', () => {
    const r = computeRelation(baygazy, zhantory)
    expect(r.lcaGen).toBe(6)
    expect(r.lcaMother).toBeNull()
  })
  it('generations skip wives', () => {
    const r = computeRelation(sakaba, dauyl)
    expect(r.lca.id).toBe(110)
    expect(r.lcaGen).toBe(7)
    expect(r.downA).toBe(5)
    expect(r.downB).toBe(6)
    expect(r.lcaMother).toBeNull()
  })
  it('sameMother: true for one wife, false for two, null when a mother is unknown', () => {
    expect(computeRelation(baygazy, barghana).sameMother).toBe(true)
    expect(computeRelation(baygazy, zhantory).sameMother).toBe(false)
    // 120 hangs straight under 96: his mother is unknown
    expect(computeRelation(baygazy, [...base, P(120)]).sameMother).toBeNull()
    expect(computeRelation([...base, P(120)], [...base, P(121)]).sameMother).toBeNull()
    // mothers further down do not count: the common ancestor is 110
    expect(computeRelation(sakaba, dauyl).sameMother).toBeNull()
  })
  it('rows carry mothers', () => {
    const r = computeRelation([...baygazy, P(120), P(1012)], zhantory)
    expect(r.rows[0].gen).toBe(7)
    expect(r.rows[0].aMother.id).toBe(103)
    expect(r.rows[0].bMother.id).toBe(107)
  })
  it('wife as target is computed from her husband', () => {
    const r = computeRelation([...base, P(103, 'wife')], baygazy)
    expect(r.kind).toBe('ancestor')
    expect(r.aIsWife).toBe(true)
    expect(r.bIsWife).toBe(false)
    expect(computeRelation([...base, P(103, 'wife')], base)).toMatchObject({ kind: 'same', aIsWife: true })
  })
})
