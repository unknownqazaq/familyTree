import { describe, it, expect } from 'vitest'
import { buildLineage, collapseLineage } from '../utils/lineage'
import { buildPersonById } from '../utils/treeUtils'
import { persons } from './fixtures/shejireTree'

const mkLine = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `p${i + 1}` }))

describe('buildLineage', () => {
  const byId = buildPersonById(persons)
  it('returns the line from the root to the person', () => {
    expect(buildLineage(6, byId).map((p) => p.id)).toEqual([1, 2, 4, 6])
  })
  it('returns [] for an unknown id', () => {
    expect(buildLineage(999, byId)).toEqual([])
  })
})

describe('collapseLineage', () => {
  it('keeps 10 nodes as is', () => {
    const items = collapseLineage(mkLine(10))
    expect(items).toHaveLength(10)
    expect(items.every((i) => i.type === 'node')).toBe(true)
    expect(items[9].gen).toBe(10)
  })
  it('collapses 13 nodes with a gap of 4', () => {
    const items = collapseLineage(mkLine(13))
    expect(items).toHaveLength(10)
    expect(items.slice(0, 3).map((i) => i.person.id)).toEqual([1, 2, 3])
    expect(items[3]).toEqual({ type: 'gap', count: 4 })
    expect(items.slice(4).map((i) => i.gen)).toEqual([8, 9, 10, 11, 12, 13])
  })
  it('collapses 11 nodes with a gap of 2', () => {
    const items = collapseLineage(mkLine(11))
    expect(items[3]).toEqual({ type: 'gap', count: 2 })
  })
})
