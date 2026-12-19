import { describe, it, expect } from 'vitest'
import { afterDeleteRoute, SHEET_H } from '../utils/treeNav.js'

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
    expect(SHEET_H).toBe(168)
  })
})
