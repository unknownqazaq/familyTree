import { describe, expect, it } from 'vitest'
import { buildChildrenByParentId, buildPersonById, buildRootIds } from '../utils/treeUtils.js'
import { buildPathIds, computeVisibleNodes } from '../utils/treeAccordion.js'
import { persons, loadedParentIds, GRANDCHILD_IDS } from './fixtures/shejireTree.js'

const personById = buildPersonById(persons)
const childrenByParentId = buildChildrenByParentId(persons)
const rootIds = buildRootIds(persons, personById)

const compute = (extra = {}) =>
  computeVisibleNodes({ personById, childrenByParentId, rootIds, loadedParentIds, selectedId: null, ...extra })

const ids = (nodes, depth) => nodes.filter((n) => n.depth === depth).map((n) => n.id)
const byId = (nodes, id) => nodes.find((n) => n.id === id)

describe('buildPathIds', () => {
  it('returns root-first path including the selected node', () => {
    expect(buildPathIds(6, personById)).toEqual([1, 2, 4, 6])
  })

  it('returns [] for unknown or null id', () => {
    expect(buildPathIds(999, personById)).toEqual([])
    expect(buildPathIds(null, personById)).toEqual([])
  })

  it('starts at the last found ancestor when a parent is missing', () => {
    const map = buildPersonById([
      { id: 2, parent_id: 77 },
      { id: 3, parent_id: 2 },
    ])
    expect(buildPathIds(3, map)).toEqual([2, 3])
  })

  it('stops on a cycle and returns what was collected', () => {
    const map = buildPersonById([
      { id: 1, parent_id: 2 },
      { id: 2, parent_id: 1 },
    ])
    expect(buildPathIds(1, map)).toEqual([2, 1])
  })
})

describe('computeVisibleNodes — no selection', () => {
  it('shows roots and their children only', () => {
    const { pathIds, nodes } = compute()
    expect(pathIds).toEqual([])
    expect(ids(nodes, 0)).toEqual([1, 9])
    expect(ids(nodes, 1)).toEqual([2, 3])
    expect(ids(nodes, 2)).toEqual([])
  })
})

describe('computeVisibleNodes — selected', () => {
  const { pathIds, nodes } = compute({ selectedId: 6 })

  it('opens the path level by level', () => {
    expect(pathIds).toEqual([1, 2, 4, 6])
    expect(ids(nodes, 0)).toEqual([1, 9])
    expect(ids(nodes, 1)).toEqual([2, 3])
    expect(ids(nodes, 2)).toEqual([4, 5])
    expect(ids(nodes, 3)).toEqual([6])
    expect(ids(nodes, 4)).toEqual(GRANDCHILD_IDS)
    expect(ids(nodes, 4)).toHaveLength(18)
  })

  it('assigns kinds', () => {
    expect(byId(nodes, 6).kind).toBe('selected')
    for (const id of [1, 2, 4]) expect(byId(nodes, id).kind).toBe('path')
    expect(byId(nodes, 3).kind).toBe('branch')
    expect(byId(nodes, 100).kind).toBe('leaf')
    expect(byId(nodes, 9).kind).toBe('leaf')
  })

  it('computes childCount only for loaded parents', () => {
    expect(byId(nodes, 6).childCount).toBe(18)
    expect(byId(nodes, 3).childCount).toBeNull()
  })

  it('links parents, labels and person', () => {
    const n = byId(nodes, 4)
    expect(n.parentId).toBe(2)
    expect(n.label).toBe('Керей')
    expect(n.person).toBe(personById.get(4))
    expect(byId(nodes, 1).parentId).toBeNull()
    expect(byId(nodes, 3).hasChildren).toBe(true)
    expect(byId(nodes, 100).hasChildren).toBe(false)
  })
})

describe('computeVisibleNodes — collapseBeforeDepth', () => {
  it('replaces upper levels with a collapsed node', () => {
    const { nodes } = compute({ selectedId: 6, collapseBeforeDepth: 2 })
    expect(ids(nodes, 0)).toEqual([])
    expect(ids(nodes, 1)).toEqual(['collapsed'])
    const c = byId(nodes, 'collapsed')
    expect(c.kind).toBe('collapsed')
    expect(c.depth).toBe(1)
    expect(c.parentId).toBeNull()
    expect(c.collapsedIds).toEqual([1, 2])
    expect(c.label).toBe('Алаш › … › Орта жүз')
    expect(byId(nodes, 4).parentId).toBe('collapsed')
    expect(byId(nodes, 5).parentId).toBe('collapsed')
    expect(byId(nodes, 6).parentId).toBe(4)
  })

  it('uses just the name when k = 1', () => {
    const { nodes } = compute({ selectedId: 6, collapseBeforeDepth: 1 })
    const c = byId(nodes, 'collapsed')
    expect(c.label).toBe('Алаш')
    expect(c.depth).toBe(0)
    expect(byId(nodes, 2).parentId).toBe('collapsed')
  })

  it('does nothing when k >= path length', () => {
    const { nodes } = compute({ selectedId: 6, collapseBeforeDepth: 4 })
    expect(byId(nodes, 'collapsed')).toBeUndefined()
    expect(ids(nodes, 0)).toEqual([1, 9])
  })
})
