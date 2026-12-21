import { describe, it, expect } from 'vitest'
import { afterDeleteRoute, parseId, SHEET_H } from '../utils/treeNav.js'

describe('afterDeleteRoute', () => {
  it('goes to the parent of a deleted child', () => {
    expect(afterDeleteRoute({ id: 6, parent_id: 4 })).toEqual({ name: 'tree-person', params: { id: 4 } })
  })

  it('goes to the bare tree for a deleted root', () => {
    expect(afterDeleteRoute({ id: 1, parent_id: null })).toEqual({ name: 'tree' })
  })
})

describe('SHEET_H', () => {
  it('is the phone sheet height', () => {
    expect(SHEET_H).toBe(116)
  })
})

describe('parseId', () => {
  it('reads a positive integer', () => {
    expect(parseId('1012')).toBe(1012)
    expect(parseId(7)).toBe(7)
  })

  it('is null when absent', () => {
    expect(parseId(undefined)).toBeNull()
    expect(parseId(null)).toBeNull()
    expect(parseId('')).toBeNull()
  })

  it('is NaN for anything that is not a positive integer', () => {
    for (const raw of ['abc', '0', '-3', '1.5', '1e3', '0x10', ' 12', '12abc', ['5']]) {
      expect(parseId(raw), String(raw)).toBeNaN()
    }
  })

  it('is NaN beyond the safe integer range (the API could never find it)', () => {
    expect(parseId(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER)
    for (const raw of ['9007199254740992', '99999999999999999999', 2 ** 53, Infinity]) {
      expect(parseId(raw), String(raw)).toBeNaN()
    }
  })
})
