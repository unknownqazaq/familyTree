import { describe, expect, it } from 'vitest'
import { buildChildrenByParentId, buildPersonById, buildRootIds } from '../utils/treeUtils.js'
import { buildPathIds, computeVisibleNodes, sideBranchDepth } from '../utils/treeAccordion.js'
import { persons, loadedParentIds, GRANDCHILD_IDS } from './fixtures/shejireTree.js'
import * as wives from './fixtures/wivesTree.js'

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

describe('computeVisibleNodes — wives as branch-mother labels', () => {
  const W = {
    personById: buildPersonById(wives.persons),
    childrenByParentId: buildChildrenByParentId(wives.persons),
  }
  W.rootIds = buildRootIds(wives.persons, W.personById)
  const computeW = (extra = {}) =>
    computeVisibleNodes({ ...W, loadedParentIds: wives.loadedParentIds, selectedId: null, ...extra })

  describe('a son (Байғазы) selected', () => {
    const { pathIds, nodes } = computeW({ selectedId: 201 })
    const husband = byId(nodes, 96)

    it('shows all 12 sons in the column after the husband, grouped by mother in sort order', () => {
      expect(husband.depth).toBe(1)
      expect(ids(nodes, 2)).toEqual([103, 201, 202, 203, 107, 204, 205, 206, 110, 207, 208, 209, 113, 210, 211, 212])
      const sons = nodes.filter((n) => wives.SON_IDS.includes(n.id))
      expect(sons).toHaveLength(12)
      sons.forEach((n) => {
        expect(n.depth).toBe(husband.depth + 1)
        expect(n.parentId).toBe(96)
      })
      expect(byId(nodes, 201).motherId).toBe(103)
      expect(byId(nodes, 212).motherId).toBe(113)
    })

    it('wives are mother nodes, not columns', () => {
      const mothers = nodes.filter((n) => n.kind === 'mother')
      expect(mothers.map((n) => n.id)).toEqual(wives.WIFE_IDS)
      mothers.forEach((m) => {
        expect(m.depth).toBe(2)
        expect(m.parentId).toBe(96)
        expect(m.empty).toBe(false)
        expect(m.person).toBe(W.personById.get(m.id))
      })
      expect(byId(nodes, 103).label).toBe('Күнбөпе')
    })

    it('Байғазы is selected, the husband is on the path, the Күнбөпе label is not selected', () => {
      expect(pathIds).toEqual([95, 96, 103, 201])
      expect(byId(nodes, 201).kind).toBe('selected')
      expect(husband.kind).toBe('path')
      expect(byId(nodes, 103).selected).toBe(false)
      expect(byId(nodes, 103).onPath).toBe(true)
      expect(byId(nodes, 107).onPath).toBe(false)
    })

    it("the husband's count is the number of sons, not wives", () => {
      expect(husband.childCount).toBe(12)
    })
  })

  it("the husband's count is null while one wife's children are not loaded", () => {
    const loaded = new Set([...wives.loadedParentIds].filter((id) => id !== 113))
    const { nodes } = computeW({ selectedId: 201, loadedParentIds: loaded })
    expect(byId(nodes, 96).childCount).toBeNull()
  })

  it('a wife selected: her husband is selected, her label is selected, all groups visible', () => {
    const { pathIds, nodes } = computeW({ selectedId: 103 })
    expect(pathIds).toEqual([95, 96])
    expect(byId(nodes, 96).kind).toBe('selected')
    expect(byId(nodes, 103).kind).toBe('mother')
    expect(byId(nodes, 103).selected).toBe(true)
    expect(byId(nodes, 107).selected).toBe(false)
    expect(ids(nodes, 2)).toHaveLength(16)
  })

  it('a wife without children gives an empty mother node; direct sons come first', () => {
    const list = [
      { id: 1, name: 'Әке', parent_id: null, has_children: true },
      { id: 2, name: 'Әйел', parent_id: 1, kind: 'wife', sort_order: 1 },
      { id: 3, name: 'Ұлы', parent_id: 1 },
    ]
    const personById2 = buildPersonById(list)
    const { nodes } = computeVisibleNodes({
      personById: personById2,
      childrenByParentId: buildChildrenByParentId(list),
      rootIds: [1],
      loadedParentIds: new Set([1, 2]),
      selectedId: 1,
    })
    expect(ids(nodes, 1)).toEqual([3, 2])
    expect(byId(nodes, 2)).toMatchObject({ kind: 'mother', empty: true, depth: 1, parentId: 1 })
    expect(byId(nodes, 3).motherId).toBeUndefined()
    expect(byId(nodes, 1).childCount).toBe(1)
  })

  it('a childless wife (has_children: false) counts as loaded without a request', () => {
    const list = [
      { id: 1, name: 'Әке', parent_id: null, has_children: true },
      { id: 2, name: 'Әйел', parent_id: 1, kind: 'wife', has_children: false },
      { id: 3, name: 'Бәйбіше', parent_id: 1, kind: 'wife', has_children: true },
      { id: 4, name: 'Ұлы', parent_id: 3 },
    ]
    const args = {
      personById: buildPersonById(list),
      childrenByParentId: buildChildrenByParentId(list),
      rootIds: [1],
      selectedId: 1,
    }
    const { nodes } = computeVisibleNodes({ ...args, loadedParentIds: new Set([1, 3]) })
    expect(byId(nodes, 1).childCount).toBe(1)
    expect(byId(nodes, 2)).toMatchObject({ kind: 'mother', empty: true, childCount: 0 })
    expect(byId(nodes, 3)).toMatchObject({ empty: false, childCount: 1 })

    // a wife with children that are not loaded yet still makes the count unknown
    const pending = computeVisibleNodes({ ...args, loadedParentIds: new Set([1]) }).nodes
    expect(byId(pending, 1).childCount).toBeNull()
    expect(byId(pending, 3)).toMatchObject({ empty: false, childCount: null })
  })

  it('collapsing counts generations without wives; a wife between collapsed nodes is collapsed too', () => {
    const list = [
      ...wives.persons,
      { id: 300, name: 'Байғазы ұлы', parent_id: 201, has_children: false, access: 'public', status: 'published' },
    ]
    const personById2 = buildPersonById(list)
    const args = {
      personById: personById2,
      childrenByParentId: buildChildrenByParentId(list),
      rootIds: [95],
      loadedParentIds: new Set([...wives.loadedParentIds, 201]),
      selectedId: 300,
    }
    const { nodes } = computeVisibleNodes({ ...args, collapseBeforeDepth: 3 })
    const c = byId(nodes, 'collapsed')
    expect(c.collapsedIds).toEqual([95, 96, 103, 201])
    expect(c.depth).toBe(2)
    expect(c.label).toBe('Машан › … › Байғазы')
    expect(byId(nodes, 300).parentId).toBe('collapsed')

    // k = 2: the husband folds; Күнбөпе's label and the sons stay in column 2
    const k2 = computeVisibleNodes({ ...args, collapseBeforeDepth: 2 }).nodes
    expect(byId(k2, 'collapsed').collapsedIds).toEqual([95, 96])
    expect(byId(k2, 103).parentId).toBe('collapsed')
    expect(byId(k2, 201).parentId).toBe('collapsed')
    expect(byId(k2, 300).parentId).toBe(201)

    // k beyond the selection's generation: nothing collapses
    expect(byId(computeVisibleNodes({ ...args, collapseBeforeDepth: 4 }).nodes, 'collapsed')).toBeUndefined()
  })
})

describe('computeVisibleNodes — children_count from the API', () => {
  const run = (list, loaded = [], selectedId = null) =>
    computeVisibleNodes({
      personById: buildPersonById(list),
      childrenByParentId: buildChildrenByParentId(list),
      rootIds: list.filter((p) => p.parent_id == null).map((p) => p.id),
      loadedParentIds: new Set(loaded),
      selectedId,
    }).nodes

  it('uses children_count when present', () => {
    const nodes = run([{ id: 1, name: 'Әке', parent_id: null, has_children: true, children_count: 7 }])
    expect(byId(nodes, 1).childCount).toBe(7)
    expect(byId(nodes, 1).hasChildren).toBe(true)
  })

  it('falls back to › without children_count', () => {
    const nodes = run([{ id: 1, name: 'Әке', parent_id: null, has_children: true }])
    expect(byId(nodes, 1).childCount).toBeNull()
    expect(byId(nodes, 1).hasChildren).toBe(true)
  })

  it('gives every visible child its own count before it is opened', () => {
    const list = [
      { id: 1, name: 'Әке', parent_id: null, has_children: true, children_count: 2 },
      { id: 2, name: 'Ұлы', parent_id: 1, has_children: true, children_count: 4 },
      { id: 3, name: 'Інісі', parent_id: 1, has_children: false, children_count: 0 },
    ]
    const nodes = run(list, [1], 1)
    expect(byId(nodes, 2).childCount).toBe(4)
    expect(byId(nodes, 3).childCount).toBe(0)
  })

  it('a wife label takes her children_count', () => {
    const list = [
      { id: 1, name: 'Әке', parent_id: null, has_children: true, children_count: 3 },
      { id: 2, name: 'Әйел', parent_id: 1, kind: 'wife', has_children: true, children_count: 3 },
    ]
    const nodes = run(list, [1], 1)
    expect(byId(nodes, 2)).toMatchObject({ kind: 'mother', childCount: 3 })
    expect(byId(nodes, 1).childCount).toBe(3)
  })

  it('prefers the loaded list over a stale children_count (optimistic add/remove)', () => {
    const list = [
      { id: 1, name: 'Әке', parent_id: null, has_children: true, children_count: 1 },
      { id: 2, name: 'Ұлы', parent_id: 1 },
      { id: 3, name: 'Жаңа ұлы', parent_id: 1 },
    ]
    expect(byId(run(list, [1], 1), 1).childCount).toBe(2)
  })
})

describe('computeVisibleNodes — several open branches (openIds)', () => {
  // Арғын (5) and Ұлы жүз (3) with loaded children, next to the line to Сақаба (6)
  const more = [
    ...persons,
    { id: 50, name: 'Қуандық', parent_id: 5, has_children: false },
    { id: 51, name: 'Сүйіндік', parent_id: 5, has_children: true },
    { id: 52, name: 'Орманшы', parent_id: 51, has_children: false },
    { id: 30, name: 'Дулат', parent_id: 3, has_children: false },
  ]
  const map = buildPersonById(more)
  const open = (openIds, extra = {}) =>
    computeVisibleNodes({
      personById: map,
      childrenByParentId: buildChildrenByParentId(more),
      rootIds,
      loadedParentIds: new Set([...loadedParentIds, 3, 5, 51]),
      selectedId: 6,
      openIds: new Set(openIds),
      ...extra,
    }).nodes

  it('shows the children of every open node, not only of the line', () => {
    const nodes = open([1, 2, 4, 6, 5, 3])
    expect(ids(nodes, 2)).toEqual([4, 5, 30])
    expect(ids(nodes, 3)).toEqual([6, 50, 51])
    expect(byId(nodes, 5)).toMatchObject({ kind: 'branch', open: true })
    expect(byId(nodes, 4)).toMatchObject({ kind: 'path', open: true })
    expect(byId(nodes, 51)).toMatchObject({ kind: 'branch', open: false })
  })

  it('a closed selected node stays selected and hides its children', () => {
    const nodes = open([1, 2, 4])
    expect(byId(nodes, 6)).toMatchObject({ kind: 'selected', open: false })
    expect(byId(nodes, 100)).toBeUndefined()
  })

  it('a node without loaded children is not open, whatever the set says', () => {
    const nodes = computeVisibleNodes({
      personById, childrenByParentId, rootIds, loadedParentIds, selectedId: 6, openIds: new Set([1, 2, 4, 6, 5]),
    }).nodes
    expect(byId(nodes, 5).open).toBe(false)
  })

  it('closing a branch hides the nested ones; opening it again brings them back', () => {
    expect(byId(open([1, 2, 4, 6, 5, 51]), 52)).toBeTruthy()
    expect(byId(open([1, 2, 4, 6, 51]), 52)).toBeUndefined()
    expect(byId(open([1, 2, 4, 6, 5, 51]), 52)).toBeTruthy()
  })

  it('sideBranchDepth: the shallowest open node outside the line', () => {
    expect(sideBranchDepth(open([1, 2, 4, 6]))).toBe(Infinity)
    expect(sideBranchDepth(open([1, 2, 4, 6, 5, 51]))).toBe(2)
    expect(sideBranchDepth(open([1, 2, 4, 6, 5, 3]))).toBe(1)
  })
})
