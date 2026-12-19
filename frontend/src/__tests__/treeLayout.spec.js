import { describe, expect, it, vi } from 'vitest'
import { buildChildrenByParentId, buildPersonById, buildRootIds } from '../utils/treeUtils.js'
import { computeVisibleNodes } from '../utils/treeAccordion.js'
import {
  LAYOUT,
  PILL,
  chooseCollapseDepth,
  estimatePillWidth,
  fitToBox,
  focusBox,
  layoutAccordion,
  nextFocusId,
} from '../utils/treeLayout.js'
import { persons, loadedParentIds, GRANDCHILD_IDS } from './fixtures/shejireTree.js'
import * as wives from './fixtures/wivesTree.js'

const personById = buildPersonById(persons)
const childrenByParentId = buildChildrenByParentId(persons)
const rootIds = buildRootIds(persons, personById)

const visible = (extra = {}) =>
  computeVisibleNodes({ personById, childrenByParentId, rootIds, loadedParentIds, selectedId: null, ...extra })

const layoutFor = (selectedId) => layoutAccordion(visible({ selectedId }).nodes)
const find = (layout, id) => layout.nodes.find((n) => n.id === id)
const ZERO = { top: 0, right: 0, bottom: 0, left: 0 }

describe('estimatePillWidth', () => {
  it('clamps short labels to the minimum', () => {
    expect(estimatePillWidth('Әли', null, false)).toBe(72)
  })

  it('clamps long labels to the maximum', () => {
    expect(estimatePillWidth('а'.repeat(60), null, false)).toBe(240)
  })

  it('is wider when a child count badge is shown', () => {
    expect(estimatePillWidth('Сақаба', 18, true)).toBeGreaterThan(estimatePillWidth('Сақаба', null, false))
  })

  it('adds room for the chevron when children are not loaded', () => {
    const chrome = PILL.padLeft + PILL.padRight + 2 * PILL.border + PILL.slack
    expect(estimatePillWidth('Сақаба', null, true)).toBe(
      Math.ceil(6 * PILL.fallbackCharW.label + chrome + PILL.gap + PILL.chevronW),
    )
  })

  it('fallback leaves a typical 16-letter Kazakh name in full (not narrower than rendered)', () => {
    // Golos Text 600 13px renders Cyrillic at about 8px per letter on average.
    const w = estimatePillWidth('Бабырқожа Төлеген', 14, true)
    const labelRoom = w - (PILL.padLeft + PILL.padRight + 2 * PILL.border) - PILL.gap - 2 * PILL.fallbackCharW.count
    expect(labelRoom).toBeGreaterThanOrEqual(17 * 8)
    expect(w).toBeLessThanOrEqual(LAYOUT.maxPillW)
  })

  it('uses measureText for the label, the count and the badge when given', () => {
    const measureText = vi.fn((text, role) => ({ label: 100, count: 15, badge: 40 })[role])
    const badgeText = vi.fn(() => 'на проверке')
    const w = estimatePillWidth('Алаш', 3, true, { measureText, badge: 'pending', badgeText })
    expect(measureText).toHaveBeenCalledWith('Алаш', 'label')
    expect(measureText).toHaveBeenCalledWith('3', 'count')
    expect(measureText).toHaveBeenCalledWith('на проверке', 'badge')
    expect(badgeText).toHaveBeenCalledWith('pending')
    const badgeW = 40 + 2 * PILL.badgePadX + 2 * PILL.badgeBorder
    const chrome = PILL.padLeft + PILL.padRight + 2 * PILL.border + PILL.slack
    expect(w).toBe(Math.ceil(100 + chrome + PILL.gap + badgeW + PILL.gap + 15))
  })

  it('clamps measured widths to the min/max', () => {
    expect(estimatePillWidth('x', null, false, { measureText: () => 1 })).toBe(LAYOUT.minPillW)
    expect(estimatePillWidth('x', null, false, { measureText: () => 999 })).toBe(LAYOUT.maxPillW)
  })
})

describe('layoutAccordion with measureText', () => {
  it('sizes pills (and columns) with the measure function, badges included', () => {
    const measureText = vi.fn((text, role) => (role === 'label' ? text.length * 10 : 8))
    const nodes = visible({ selectedId: 4 }).nodes.map((n) =>
      n.id === 5 ? { ...n, person: { ...n.person, status: 'pending' } } : n,
    )
    const layout = layoutAccordion(nodes, { measureText, badgeText: (b) => `badge-${b}` })
    expect(measureText).toHaveBeenCalledWith('Керей', 'label')
    expect(measureText).toHaveBeenCalledWith('badge-pending', 'badge')
    const keri = layout.nodes.find((n) => n.id === 4)
    expect(keri.w).toBe(estimatePillWidth('Керей', keri.childCount, keri.hasChildren, { measureText }))
    const col = layout.columns.find((c) => c.depth === 2)
    expect(col.w).toBe(Math.max(...layout.nodes.filter((n) => n.depth === 2).map((n) => n.w)))
    expect(find(layout, 5).w).toBeGreaterThan(estimatePillWidth('Арғын', null, true, { measureText }))
  })
})

describe('layoutAccordion', () => {
  it('stacks the 18 children of the selected node with an exact row step', () => {
    const layout = layoutFor(6)
    const ys = GRANDCHILD_IDS.map((id) => find(layout, id).y)
    expect(new Set(ys).size).toBe(18)
    ys.slice(1).forEach((y, i) => expect(y - ys[i]).toBe(LAYOUT.rowStep))
  })

  it('centres the children group on the selected node', () => {
    const layout = layoutFor(6)
    const ys = GRANDCHILD_IDS.map((id) => find(layout, id).y)
    const mean = ys.reduce((a, b) => a + b, 0) / ys.length
    expect(mean).toBeCloseTo(find(layout, 6).y, 6)
  })

  it('keeps every pair of nodes in a column at least a row step apart', () => {
    const layout = layoutFor(6)
    const byDepth = new Map()
    layout.nodes.forEach((n) => byDepth.set(n.depth, [...(byDepth.get(n.depth) || []), n.y]))
    byDepth.forEach((ys) => {
      const sorted = [...ys].sort((a, b) => a - b)
      sorted.slice(1).forEach((y, i) => expect(y - sorted[i]).toBeGreaterThanOrEqual(LAYOUT.rowStep))
    })
  })

  it('does not let sibling groups of different parents overlap', () => {
    const mk = (id, parentId, depth) => ({
      id,
      label: `n${id}`,
      depth,
      parentId,
      kind: 'leaf',
      childCount: null,
      hasChildren: false,
      person: null,
    })
    const nodes = [
      mk(1, null, 0),
      mk(2, null, 0),
      mk(11, 1, 1),
      mk(12, 1, 1),
      mk(13, 1, 1),
      mk(21, 2, 1),
      mk(22, 2, 1),
      mk(23, 2, 1),
    ]
    const layout = layoutAccordion(nodes)
    const g1 = [11, 12, 13].map((id) => find(layout, id).y)
    const g2 = [21, 22, 23].map((id) => find(layout, id).y)
    expect(Math.min(...g2)).toBeGreaterThanOrEqual(Math.max(...g1) + LAYOUT.rowStep)
    expect(g1).toEqual([...g1].sort((a, b) => a - b))
  })

  it('emits an edge from the end of the parent pill to the child', () => {
    const layout = layoutFor(6)
    const p = find(layout, 6)
    const edge = layout.edges.find((e) => e.from === 6 && e.to === 100)
    expect(edge).toBeTruthy()
    expect(edge.d.startsWith(`M${p.x + p.w},`)).toBe(true)
  })

  it('produces one column per depth', () => {
    expect(layoutFor(6).columns.map((c) => c.depth)).toEqual([0, 1, 2, 3, 4])
  })

  it('starts the first column at pad and the first pill top at pad', () => {
    const layout = layoutFor(6)
    expect(layout.columns[0].x).toBe(LAYOUT.pad)
    expect(Math.min(...layout.nodes.map((n) => n.y - n.h / 2))).toBe(LAYOUT.pad)
  })

  it('bounds contain every pill', () => {
    const { nodes, bounds } = layoutFor(6)
    nodes.forEach((n) => {
      expect(n.x).toBeGreaterThanOrEqual(bounds.x)
      expect(n.x + n.w).toBeLessThanOrEqual(bounds.x + bounds.w)
      expect(n.y + n.h / 2).toBeLessThanOrEqual(bounds.y + bounds.h)
    })
  })

  it('lays out a collapsed first column', () => {
    const layout = layoutAccordion(visible({ selectedId: 6, collapseBeforeDepth: 2 }).nodes)
    expect(layout.columns[0].depth).toBe(1)
    expect(layout.edges.some((e) => e.from === 'collapsed')).toBe(true)
  })

  it('handles an empty list', () => {
    const layout = layoutAccordion([])
    expect(layout.nodes).toEqual([])
    expect(layout.edges).toEqual([])
  })
})

describe('chooseCollapseDepth', () => {
  const columns = layoutFor(6).columns

  it('collapses nothing on a wide viewport', () => {
    expect(chooseCollapseDepth(columns, 4, 2000, 0.75)).toBe(0)
  })

  it('collapses some columns on a phone', () => {
    const k = chooseCollapseDepth(columns, 4, 390, 0.75)
    expect(k).toBeGreaterThan(0)
    expect(k).toBeLessThanOrEqual(3)
  })
})

describe('focusBox', () => {
  it('returns bounds without selection', () => {
    const layout = layoutFor(null)
    expect(focusBox(layout, null)).toEqual(layout.bounds)
  })

  it('covers path nodes and the children of the selected node', () => {
    const layout = layoutFor(6)
    const box = focusBox(layout, 6)
    const covered = [1, 2, 4, 6, 100, 117].map((id) => find(layout, id))
    covered.forEach((n) => {
      expect(box.x).toBeLessThanOrEqual(n.x)
      expect(box.x + box.w).toBeGreaterThanOrEqual(n.x + n.w)
      expect(box.y).toBeLessThanOrEqual(n.y - n.h / 2)
      expect(box.y + box.h).toBeGreaterThanOrEqual(n.y + n.h / 2)
    })
    const top = find(layout, 100)
    expect(box.y).toBe(top.y - top.h / 2)
  })
})

describe('fitToBox', () => {
  it('caps the scale at the maximum and centres the box', () => {
    const r = fitToBox({ x: 0, y: 0, w: 400, h: 200 }, { width: 800, height: 400 }, ZERO)
    expect(r.scale).toBe(1.25)
    expect(r.panX).toBe((800 - 400 * 1.25) / 2)
    expect(r.panY).toBe((400 - 200 * 1.25) / 2)
  })

  it('centres within the area left by insets', () => {
    const r = fitToBox(
      { x: 0, y: 0, w: 400, h: 200 },
      { width: 800, height: 400 },
      { top: 0, right: 0, bottom: 0, left: 200 },
    )
    expect(r.scale).toBe(1.25)
    expect(r.panX).toBe(200 + (600 - 500) / 2)
  })

  it('puts the anchor in the centre when clamped to the minimum scale', () => {
    const r = fitToBox({ x: 0, y: 0, w: 4000, h: 4000 }, { width: 800, height: 400 }, ZERO, undefined, {
      x: 100,
      y: 100,
    })
    expect(r.scale).toBe(0.75)
    expect(r.panX).toBe(400 - 100 * 0.75)
    expect(r.panY).toBe(200 - 100 * 0.75)
  })

  it('ignores the anchor when the box fits', () => {
    const r = fitToBox({ x: 0, y: 0, w: 800, h: 400 }, { width: 800, height: 400 }, ZERO, undefined, {
      x: 5,
      y: 5,
    })
    expect(r.scale).toBe(1)
    expect(r.panX).toBe(0)
  })
})

describe('nextFocusId', () => {
  const layout = layoutFor(6)
  const placed = layout.nodes

  it('ArrowLeft goes to the parent', () => {
    expect(nextFocusId('ArrowLeft', 100, placed)).toBe(6)
  })

  it('ArrowLeft on a root is null', () => {
    expect(nextFocusId('ArrowLeft', 1, placed)).toBeNull()
  })

  it('ArrowRight goes to the topmost child', () => {
    expect(nextFocusId('ArrowRight', 6, placed)).toBe(100)
  })

  it('ArrowRight on a node without visible children is null', () => {
    expect(nextFocusId('ArrowRight', 100, placed)).toBeNull()
  })

  it('ArrowDown / ArrowUp move within the column', () => {
    expect(nextFocusId('ArrowDown', 100, placed)).toBe(101)
    expect(nextFocusId('ArrowUp', 101, placed)).toBe(100)
    expect(nextFocusId('ArrowUp', 100, placed)).toBeNull()
    expect(nextFocusId('ArrowDown', 117, placed)).toBeNull()
  })

  it('returns null for unknown ids and keys', () => {
    expect(nextFocusId('ArrowDown', 999, placed)).toBeNull()
    expect(nextFocusId('Enter', 6, placed)).toBeNull()
  })
})

describe('layoutAccordion — branch-mother labels', () => {
  const W = { personById: buildPersonById(wives.persons), childrenByParentId: buildChildrenByParentId(wives.persons) }
  const nodesW = (selectedId) =>
    computeVisibleNodes({ ...W, rootIds: [95], loadedParentIds: wives.loadedParentIds, selectedId }).nodes
  const layout = layoutAccordion(nodesW(201))
  const top = (n) => n.y - n.h / 2

  it('a label takes motherH vertically, its sons stand right under it', () => {
    expect(LAYOUT.motherH).toBe(22)
    const label = find(layout, 103)
    expect(label.h).toBe(LAYOUT.motherH)
    expect(top(find(layout, 201)) - top(label)).toBe(LAYOUT.motherH)
    expect(find(layout, 202).y - find(layout, 201).y).toBe(LAYOUT.rowStep)
    // the next group's label follows the previous group's last son by one row step
    expect(top(find(layout, 107)) - top(find(layout, 203))).toBe(LAYOUT.rowStep)
    expect(top(find(layout, 204)) - top(find(layout, 107))).toBe(LAYOUT.motherH)
  })

  it('labels and sons share the column after the husband; no column for wives', () => {
    expect(layout.columns.map((c) => c.depth)).toEqual([0, 1, 2])
    const col = layout.columns.find((c) => c.depth === 2)
    expect(find(layout, 103).x).toBe(col.x)
    expect(find(layout, 201).x).toBe(col.x)
  })

  it('centres the whole group (labels included) on the husband', () => {
    const group = layout.nodes.filter((n) => n.parentId === 96)
    const y0 = Math.min(...group.map(top))
    const y1 = Math.max(...group.map((n) => n.y + n.h / 2))
    expect((y0 + y1) / 2).toBeCloseTo(find(layout, 96).y, 6)
  })

  it('draws edges from the husband to the sons, none to the labels', () => {
    expect(layout.edges.some((e) => wives.WIFE_IDS.includes(e.to))).toBe(false)
    for (const id of wives.SON_IDS) expect(layout.edges.some((e) => e.from === 96 && e.to === id)).toBe(true)
  })

  it('sizes a label by its text', () => {
    const measureText = (text) => text.length * 10
    const l = layoutAccordion(nodesW(201), { measureText, motherText: (name) => `${name} — мать ветки` })
    const kunbope = find(l, 103)
    expect(kunbope.w).toBeGreaterThanOrEqual('Күнбөпе — мать ветки'.length * 10)
    expect(find(l, 110).w).toBeLessThan(kunbope.w) // Бейбіт is shorter
  })

  it('a label without sons takes two rows («no sons yet»)', () => {
    const nodes = [
      { id: 1, label: 'Әке', depth: 0, parentId: null, kind: 'selected', childCount: 1, hasChildren: true, person: null },
      { id: 2, label: 'Әйел', depth: 1, parentId: 1, kind: 'mother', childCount: 0, hasChildren: false, person: null, empty: true },
      { id: 3, label: 'Ұлы', depth: 1, parentId: 1, kind: 'leaf', childCount: null, hasChildren: false, person: null },
    ]
    const l = layoutAccordion(nodes, { measureText: (t) => t.length * 10, motherText: (n) => n, noSonsText: () => 'x'.repeat(15) })
    expect(find(l, 2).h).toBe(2 * LAYOUT.motherH)
    expect(find(l, 2).w).toBeGreaterThanOrEqual(150)
    expect(top(find(l, 3)) - top(find(l, 2))).toBe(2 * LAYOUT.motherH)
  })

  it('arrow keys skip the labels', () => {
    const placed = layout.nodes
    expect(nextFocusId('ArrowDown', 203, placed)).toBe(204)
    expect(nextFocusId('ArrowUp', 204, placed)).toBe(203)
    expect(nextFocusId('ArrowUp', 201, placed)).toBeNull()
    expect(nextFocusId('ArrowRight', 96, placed)).toBe(201)
    expect(nextFocusId('ArrowLeft', 204, placed)).toBe(96)
  })
})
