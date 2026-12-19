import { describe, it, expect } from 'vitest'
import { buildLineage, collapseLineage, generationNumbers, isWife } from '../utils/lineage'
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

const NAMES = [
  [1, 'Алаш'], [2, 'a2'], [3, 'a3'], [4, 'a4'], [92, 'Машан'], [96, '18.Жанжігіт'],
  [103, 'Күнбөпе', 'wife'], [110, 'Байғазы'], [111, 'ЕСЕНТАЙ'], [112, 'Дүтбай'],
  [113, 'Кәрібай'], [114, 'Сеңге'], [1012, 'Сақаба'],
]
const realLine = (withKind = true) =>
  NAMES.map(([id, name, kind]) => ({ id, name, ...(withKind && kind ? { kind } : {}) }))

describe('wives are not generations', () => {
  it('isWife', () => {
    expect(isWife({ kind: 'wife' })).toBe(true)
    expect(isWife({ kind: 'person' })).toBe(false)
    expect(isWife({})).toBe(false)
    expect(isWife(null)).toBe(false)
  })
  it('numbers skip the wife', () => {
    expect(generationNumbers(realLine())).toEqual([1, 2, 3, 4, 5, 6, null, 7, 8, 9, 10, 11, 12])
  })
  it('without kind numbers are 1..13', () => {
    expect(generationNumbers(realLine(false))).toEqual(Array.from({ length: 13 }, (_, i) => i + 1))
  })
  it('collapse counts non-wives and keeps wife with her son', () => {
    const items = collapseLineage(realLine())
    expect(items.slice(0, 3).map((i) => i.gen)).toEqual([1, 2, 3])
    expect(items[3]).toEqual({ type: 'gap', count: 3 })
    const tail = items.slice(4)
    expect(tail.map((i) => i.person.name)).toEqual([
      'Күнбөпе', 'Байғазы', 'ЕСЕНТАЙ', 'Дүтбай', 'Кәрібай', 'Сеңге', 'Сақаба',
    ])
    expect(tail[0].gen).toBeNull()
  })
  it('trailing wife stays last with gen null', () => {
    const line = [{ id: 1 }, { id: 2 }, { id: 3, kind: 'wife' }]
    const items = collapseLineage(line)
    expect(items.map((i) => i.gen)).toEqual([1, 2, null])
  })
})
