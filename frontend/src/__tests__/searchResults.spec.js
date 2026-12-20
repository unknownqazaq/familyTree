import { describe, expect, it } from 'vitest'
import { duplicateIds, fatherTally } from '../utils/searchResults'

const r = (id, name, father) => ({ id, name, father })
const sakaba = { id: 5, name: 'Сақаба' }
const burkit = { id: 6, name: 'Бүркітбай' }

describe('fatherTally', () => {
  it('tallies fathers by frequency', () => {
    const list = [r(1, 'Құсайын', burkit), r(2, 'Құсайын', sakaba), r(3, 'Құсайын', sakaba)]
    expect(fatherTally(list)).toEqual([
      { name: 'Сақаба', count: 2 },
      { name: 'Бүркітбай', count: 1 },
    ])
  })

  it('breaks ties by name and skips results without a father', () => {
    const list = [r(1, 'А', { id: 9, name: 'Милю' }), r(2, 'А', burkit), r(3, 'А', null), r(4, 'А')]
    expect(fatherTally(list)).toEqual([
      { name: 'Бүркітбай', count: 1 },
      { name: 'Милю', count: 1 },
    ])
  })

  it('handles no results', () => {
    expect(fatherTally(undefined)).toEqual([])
    expect(fatherTally([])).toEqual([])
  })
})

describe('duplicateIds', () => {
  it('flags same name with same father as duplicates', () => {
    const list = [r(1, 'Құсайын', sakaba), r(2, 'Құсайын', sakaba), r(3, 'Құсайын', { id: 6, name: 'Сақаба' })]
    expect([...duplicateIds(list)].sort()).toEqual([1, 2])
  })

  it('never flags results without a father', () => {
    const list = [r(1, 'Құсайын', null), r(2, 'Құсайын', null), r(3, 'Құсайын')]
    expect(duplicateIds(list).size).toBe(0)
  })

  it('different names under one father are not duplicates', () => {
    const list = [r(1, 'Құсайын', sakaba), r(2, 'Хасен', sakaba)]
    expect(duplicateIds(list).size).toBe(0)
  })
})
