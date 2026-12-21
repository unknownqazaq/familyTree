import { describe, expect, it, vi } from 'vitest'
import { buildChildrenByParentId, buildPersonById, buildRootIds } from '../utils/treeUtils.js'
import { computeVisibleNodes } from '../utils/treeAccordion.js'
import {
  LAYOUT,
  PILL,
  chooseCollapseDepth,
  collapsedColumnW,
  coreBox,
  edgePath,
  estimateMotherWidth,
  estimatePillWidth,
  fitToBox,
  focusBox,
  layoutAccordion,
  nextFocusId,
  revealShift,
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
    expect(estimatePillWidth('Әли', null, false)).toBe(LAYOUT.minPillW)
  })

  it('clamps long labels to the maximum', () => {
    expect(estimatePillWidth('а'.repeat(60), null, false)).toBe(240)
  })

  it('is wider when a child count badge is shown', () => {
    // a name long enough to be above minPillW
    const name = 'Бабырқожа Төлеген'
    expect(estimatePillWidth(name, 18, true)).toBeGreaterThan(estimatePillWidth(name, null, false))
  })

  it('adds room for the chevron when children are not loaded', () => {
    const measureText = (text) => text.length * 25
    const chrome = PILL.padLeft + PILL.padRight + 2 * PILL.border + PILL.slack
    expect(estimatePillWidth('Сақаба', null, true, { measureText })).toBe(
      Math.ceil(6 * 25 + chrome + PILL.gap + PILL.chevronW),
    )
  })

  it('a closed branch has room for the count and the chevron; an open one for the count only', () => {
    const measureText = (text, role) => (role === 'label' ? 120 : 10 * text.length)
    const chrome = PILL.padLeft + PILL.padRight + 2 * PILL.border + PILL.slack
    expect(estimatePillWidth('Сақаба', 14, true, { measureText })).toBe(
      Math.ceil(120 + chrome + PILL.gap + 20 + PILL.endGap + PILL.chevronW),
    )
    expect(estimatePillWidth('Сақаба', 14, true, { measureText, open: true })).toBe(
      Math.ceil(120 + chrome + PILL.gap + 20),
    )
  })

  it('a zero count takes no room (the pill shows nothing)', () => {
    const measureText = (text, role) => (role === 'label' ? 120 : 10 * text.length)
    expect(estimatePillWidth('Сақаба', 0, false, { measureText })).toBe(
      estimatePillWidth('Сақаба', null, false, { measureText }),
    )
  })

  it('fallback leaves a typical 16-letter Kazakh name in full (not narrower than rendered)', () => {
    // Golos Text 600 14px renders Cyrillic at about 8.6px per letter on average.
    expect(PILL.fontSize).toBe(14)
    const w = estimatePillWidth('Бабырқожа Төлеген', 14, true)
    const end = PILL.gap + 2 * PILL.fallbackCharW.count + PILL.endGap + PILL.chevronW
    const labelRoom = w - (PILL.padLeft + PILL.padRight + 2 * PILL.border) - end
    expect(labelRoom).toBeGreaterThanOrEqual(17 * 8.6)
    expect(w).toBeLessThanOrEqual(LAYOUT.maxPillW)
  })

  it('uses measureText for the label, the count and the badge when given', () => {
    const measureText = vi.fn((text, role) => ({ label: 100, count: 15, badge: 40 })[role])
    const badgeText = vi.fn(() => 'на проверке')
    const w = estimatePillWidth('Алаш', 3, true, { measureText, badge: 'pending', badgeText, open: true })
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
    // wide enough that the badge shows above the minPillW clamp
    const measureText = vi.fn((text, role) => (role === 'label' ? text.length * 25 : 8))
    const nodes = visible({ selectedId: 4 }).nodes.map((n) =>
      n.id === 5 ? { ...n, person: { ...n.person, status: 'pending' } } : n,
    )
    const layout = layoutAccordion(nodes, { measureText, badgeText: (b) => `badge-${b}` })
    expect(measureText).toHaveBeenCalledWith('Керей', 'label')
    expect(measureText).toHaveBeenCalledWith('badge-pending', 'badge')
    const col = layout.columns.find((c) => c.depth === 2)
    const inCol = layout.nodes.filter((n) => n.depth === 2)
    inCol.forEach((n) => expect(n.w).toBe(col.w))
    const keri = find(layout, 4)
    expect(col.w).toBeGreaterThanOrEqual(
      estimatePillWidth('Керей', keri.childCount, keri.hasChildren, { measureText, open: true }),
    )
    // Арғын (5) is pending: its badge widens the whole column
    const argyn = find(layout, 5)
    const withBadge = estimatePillWidth('Арғын', argyn.childCount, argyn.hasChildren, {
      measureText,
      badge: 'pending',
      badgeText: (b) => `badge-${b}`,
    })
    expect(withBadge).toBeGreaterThan(estimatePillWidth('Арғын', argyn.childCount, argyn.hasChildren, { measureText }))
    expect(col.w).toBe(
      Math.max(
        withBadge,
        ...inCol
          .filter((n) => n.id !== 5)
          .map((n) =>
            estimatePillWidth(n.label, n.childCount, n.hasChildren, { measureText, open: n.kind === 'path' || n.kind === 'selected' }),
          ),
      ),
    )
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

  it('a selected root counts the other visible roots as its siblings', () => {
    const layout = layoutFor(9)
    const box = focusBox(layout, 9)
    const other = find(layout, 1)
    expect(other.parentId).toBeNull()
    expect(box.y).toBeLessThanOrEqual(other.y - other.h / 2)
    expect(box.y + box.h).toBeGreaterThanOrEqual(other.y + other.h / 2)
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

  // A phone with the whole line: the box (ancestors far to the left) overflows.
  const WIDE = { x: -3000, y: 0, w: 3600, h: 300 }
  const PHONE = { width: 390, height: 600 }
  const SIDES = { top: 0, right: 16, bottom: 0, left: 16 }

  it('puts a core that fits at the right inset, so the ancestors fill the left', () => {
    const core = { x: 100, y: 0, w: 400, h: 300 }
    const r = fitToBox(WIDE, PHONE, SIDES, undefined, { x: 150, y: 150, core })
    expect(r.scale).toBe(0.75)
    expect((core.x + core.w) * r.scale + r.panX).toBe(390 - 16)
    expect(core.x * r.scale + r.panX).toBeGreaterThanOrEqual(16)
    // the vertical axis is unchanged: the box fits, so it is centred
    expect(r.panY).toBe(fitToBox(WIDE, PHONE, SIDES, undefined, { x: 150, y: 150 }).panY)
  })

  it('puts a core wider than the screen at the left inset: the selection first', () => {
    const core = { x: 100, y: 0, w: 900, h: 300 }
    const r = fitToBox(WIDE, PHONE, SIDES, undefined, { x: 150, y: 150, core })
    expect(core.x * r.scale + r.panX).toBe(16)
  })

  it('ignores the core when the box fits', () => {
    const box = { x: 0, y: 0, w: 400, h: 300 }
    const r = fitToBox(box, PHONE, SIDES, undefined, { x: 5, y: 5, core: { x: 300, y: 0, w: 100, h: 50 } })
    expect(r).toEqual(fitToBox(box, PHONE, SIDES))
  })
})

describe('coreBox', () => {
  it('is the selected node with its children', () => {
    const layout = layoutFor(6)
    const sel = layout.nodes.find((n) => n.id === 6)
    const kids = layout.nodes.filter((n) => n.parentId === 6)
    expect(kids.length).toBeGreaterThan(0)
    const core = coreBox(layout, 6)
    expect(core.x).toBe(sel.x)
    expect(core.x + core.w).toBe(Math.max(...kids.map((n) => n.x + n.w)))
    expect(core.y).toBe(Math.min(sel.y - sel.h / 2, ...kids.map((n) => n.y - n.h / 2)))
  })

  it('is null without a selection', () => {
    expect(coreBox(layoutFor(6), null)).toBeNull()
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
    const label = find(layout, 103)
    expect(label.h).toBe(LAYOUT.motherH)
    expect(top(find(layout, 201)) - top(label)).toBe(LAYOUT.motherH)
    expect(find(layout, 202).y - find(layout, 201).y).toBe(LAYOUT.rowStep)
    expect(top(find(layout, 204)) - top(find(layout, 107))).toBe(LAYOUT.motherH)
  })

  it('separates mother groups by groupGap', () => {
    expect(LAYOUT.groupGap).toBe(19)
    const bottom = (n) => n.y + n.h / 2
    const { rowStep, pillH, groupGap, motherH } = LAYOUT
    // last son of Күнбөпе → Жүзбике's label → her first son
    expect(top(find(layout, 107)) - bottom(find(layout, 203))).toBe(rowStep - pillH + groupGap)
    expect(top(find(layout, 204)) - bottom(find(layout, 203))).toBe(rowStep - pillH + groupGap + motherH)
    // and the same before the 3rd and 4th groups
    expect(top(find(layout, 207)) - bottom(find(layout, 206))).toBe(rowStep - pillH + groupGap + motherH)
    expect(top(find(layout, 210)) - bottom(find(layout, 209))).toBe(rowStep - pillH + groupGap + motherH)
    // no gap before the first group: it starts the column, centred on the husband
    const group = layout.nodes.filter((n) => n.parentId === 96)
    expect(Math.min(...group.map(top))).toBe(top(find(layout, 103)))
    expect((top(find(layout, 103)) + bottom(find(layout, 212))) / 2).toBeCloseTo(find(layout, 96).y, 6)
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

  it('sizes the column by the widest label; a label takes the column width', () => {
    const measureText = (text) => text.length * 10
    const l = layoutAccordion(nodesW(201), { measureText, motherText: (name) => `${name} — мать ветки` })
    const col = l.columns.find((c) => c.depth === 2)
    const kunbope = find(l, 103)
    expect(kunbope.w).toBe(col.w)
    expect(find(l, 110).w).toBe(col.w)
    expect(col.w).toBeGreaterThanOrEqual('Күнбөпе — мать ветки'.length * 10)
    expect(col.w).toBe(estimateMotherWidth(find(l, 103), { measureText, motherText: (name) => `${name} — мать ветки` }))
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

  it('focusBox covers the selected son\'s whole column group (siblings and labels), so the fit shows it', () => {
    const box = focusBox(layout, 201)
    for (const id of [103, 113, 212, 96]) {
      const n = find(layout, id)
      expect(box.y).toBeLessThanOrEqual(n.y - n.h / 2)
      expect(box.y + box.h).toBeGreaterThanOrEqual(n.y + n.h / 2)
    }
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

describe('Tree A: one width per column, bands and edges', () => {
  const mk = (id, label, parentId, depth, over = {}) => ({
    id,
    label,
    depth,
    parentId,
    kind: 'leaf',
    childCount: null,
    hasChildren: false,
    person: null,
    ...over,
  })
  const measureText = (text) => [...text].length * 9

  it('gives every pill in a column the column width', () => {
    const nodes = [
      mk(1, 'Машан', null, 0, { kind: 'selected', childCount: 2, hasChildren: true }),
      mk(2, 'Ай', 1, 1),
      mk(3, 'Жанжігіт', 1, 1, { kind: 'branch', childCount: 12, hasChildren: true }),
    ]
    const l = layoutAccordion(nodes, { measureText })
    const col = l.columns[1]
    expect(find(l, 2).w).toBe(col.w)
    expect(find(l, 3).w).toBe(col.w)
    expect(col.w).toBe(estimatePillWidth('Жанжігіт', 12, true, { measureText }))
    expect(col.w).toBeGreaterThan(estimatePillWidth('Ай', null, false, { measureText }) - 1)
  })

  it('caps the column at maxPillW and keeps the count', () => {
    const nodes = [
      mk(1, 'Машан', null, 0, { kind: 'selected', childCount: 1, hasChildren: true }),
      mk(2, 'а'.repeat(80), 1, 1, { kind: 'branch', childCount: 5, hasChildren: true }),
    ]
    const l = layoutAccordion(nodes, { measureText })
    expect(l.columns[1].w).toBe(LAYOUT.maxPillW)
    expect(find(l, 2).w).toBe(LAYOUT.maxPillW)
    expect(find(l, 2).childCount).toBe(5)
  })

  it('draws smooth edges from the right of the parent to the left of the child', () => {
    expect(edgePath(100, 50, 156, 88)).toBe('M100,50 C128,50 128,88 156,88')
    const collapsed = layoutAccordion(visible({ selectedId: 6, collapseBeforeDepth: 2 }).nodes)
    for (const l of [layoutFor(6), collapsed]) {
      expect(l.edges.length).toBeGreaterThan(0)
      l.edges.forEach((e) => {
        const p = find(l, e.from)
        const c = find(l, e.to)
        expect(e.d).toBe(edgePath(p.x + p.w, p.y, c.x, c.y))
      })
    }
  })

  it('bands every other column', () => {
    const cols = layoutFor(6).columns
    expect(cols.map((c) => c.band)).toEqual([true, false, true, false, true])
  })

  it('keeps a constant column step: column width + colGap', () => {
    const cols = layoutFor(6).columns
    cols.slice(1).forEach((c, i) => expect(c.x - cols[i].x).toBe(cols[i].w + LAYOUT.colGap))
  })

  it('steps rows by 38', () => {
    expect(LAYOUT.rowStep).toBe(38)
    expect(LAYOUT.pillH).toBe(32)
    const l = layoutFor(6)
    expect(find(l, 101).y - find(l, 100).y).toBe(38)
  })
})

describe('Fix round 1: board column widths, phone minimum, fit below the label strip', () => {
  it('a desktop column is at least 170 wide, as on the board', () => {
    expect(LAYOUT.minPillW).toBe(170)
    layoutFor(6).columns.forEach((c) => expect(c.w).toBeGreaterThanOrEqual(170))
    expect(estimatePillWidth('Машан', 7, true, { open: true })).toBe(170)
  })

  it('a phone passes a smaller minimum column width', () => {
    const phone = layoutAccordion(visible({ selectedId: 6 }).nodes, { minPillW: 120 })
    expect(phone.columns.some((c) => c.w < 170)).toBe(true)
    phone.columns.forEach((c) => expect(c.w).toBeGreaterThanOrEqual(120))
    phone.nodes.forEach((n) => expect(n.w).toBe(phone.columns.find((c) => c.depth === n.depth).w))
    expect(estimatePillWidth('Әли', null, false, { minPillW: 120 })).toBe(120)
  })

  it('chooseCollapseDepth reserves at least the minimum column width for the collapsed column', () => {
    const cols = [0, 1, 2, 3].map((depth, i) => ({ depth, x: i * 296, w: 240, band: i % 2 === 0 }))
    const { colGap, pad } = LAYOUT
    // k = 1 fits exactly when the collapsed column is collapsedColumnW() wide
    const exact = 3 * 240 + 2 * colGap + collapsedColumnW() + colGap + 2 * pad
    expect(collapsedColumnW()).toBeGreaterThanOrEqual(LAYOUT.minPillW)
    expect(chooseCollapseDepth(cols, 4, exact, 1)).toBe(1)
    expect(chooseCollapseDepth(cols, 4, exact - 1, 1)).toBe(2)
    // a wider minimum makes the collapsed column wider too
    expect(collapsedColumnW({ minPillW: 230 })).toBe(230)
    expect(chooseCollapseDepth(cols, 4, exact, 1, { minPillW: 230 })).toBe(2)
  })

  it('measures labels at the selected pill weight (700) so names are not cut', () => {
    expect(PILL.fontWeight).toBe(700)
  })

  it('fitToBox centres an axis that fits even when the other one needs the anchor', () => {
    // too wide for the viewport at any allowed scale, but short enough to fit vertically
    const box = { x: 0, y: 0, w: 4000, h: 300 }
    const r = fitToBox(box, { width: 800, height: 600 }, { top: 48, right: 0, bottom: 0, left: 0 }, undefined, { x: 100, y: 280 })
    expect(r.scale).toBe(0.75)
    expect(r.panX).toBe(400 - 100 * 0.75) // x: the anchor
    expect(r.panY).toBe(48 + (552 - 300 * 0.75) / 2) // y: the box, centred below the inset
  })
})

describe('layoutAccordion — several open branches', () => {
  const mk = (id, parentId, depth, over = {}) => ({
    id, label: `n${id}`, depth, parentId, kind: 'leaf', childCount: null, hasChildren: false, person: null, ...over,
  })
  const top = (n) => n.y - n.h / 2
  const bottom = (n) => n.y + n.h / 2
  const group = (l, parentId) => l.nodes.filter((n) => n.parentId === parentId)
  const kids = (parentId, depth, count) => Array.from({ length: count }, (_, i) => mk(parentId * 100 + i, parentId, depth))
  const expectCentred = (l, parentId) => {
    const g = group(l, parentId)
    const mid = (Math.min(...g.map(top)) + Math.max(...g.map(bottom))) / 2
    expect(mid).toBeCloseTo(find(l, parentId).y, 6)
  }

  it('neighbouring branches get their own rows and every parent stays centred on its children', () => {
    const l = layoutAccordion([
      mk(1, null, 0),
      mk(11, 1, 1), mk(12, 1, 1), mk(13, 1, 1),
      ...kids(11, 2, 6), ...kids(12, 2, 1), ...kids(13, 2, 4),
    ])
    ;[1, 11, 12, 13].forEach((id) => expectCentred(l, id))
    const gap = (a, b) => Math.min(...group(l, b).map(top)) - Math.max(...group(l, a).map(bottom))
    expect(gap(11, 12)).toBeGreaterThanOrEqual(LAYOUT.branchGap)
    expect(gap(12, 13)).toBeGreaterThanOrEqual(LAYOUT.branchGap)
  })

  it('branches of different depth do not run into each other further down', () => {
    const l = layoutAccordion([
      mk(1, null, 0),
      mk(11, 1, 1), mk(12, 1, 1),
      mk(21, 11, 2), mk(22, 12, 2),
      ...kids(21, 3, 9), ...kids(22, 3, 9),
    ])
    const last = Math.max(...group(l, 21).map(bottom))
    expect(Math.min(...group(l, 22).map(top)) - last).toBeGreaterThanOrEqual(LAYOUT.branchGap)
    ;[1, 11, 12, 21, 22].forEach((id) => expectCentred(l, id))
  })

  it('closed siblings keep the usual step next to an open branch', () => {
    const l = layoutAccordion([mk(1, null, 0), mk(11, 1, 1), mk(12, 1, 1), mk(13, 1, 1), ...kids(11, 2, 8)])
    expect(find(l, 12).y - find(l, 11).y).toBe(LAYOUT.rowStep)
    expect(find(l, 13).y - find(l, 12).y).toBe(LAYOUT.rowStep)
  })

  it('a branch-mother label moves down together with her first son', () => {
    const l = layoutAccordion([
      mk(1, null, 0),
      mk(90, 1, 1, { kind: 'mother' }), mk(11, 1, 1),
      mk(91, 1, 1, { kind: 'mother' }), mk(12, 1, 1),
      ...kids(11, 2, 7), ...kids(12, 2, 7),
    ])
    expect(find(l, 12).y - find(l, 11).y).toBeGreaterThan(4 * LAYOUT.rowStep)
    expect(top(find(l, 12)) - top(find(l, 91))).toBe(LAYOUT.motherH)
    expect(top(find(l, 11)) - top(find(l, 90))).toBe(LAYOUT.motherH)
  })
})

describe('revealShift', () => {
  const node = { x: 100, y: 100, w: 100, h: 32 }
  const viewport = { width: 400, height: 300 }
  const camera = { scale: 1, panX: 0, panY: 0 }
  const shift = (box, over = {}) => revealShift(node, box, viewport, over.insets ?? ZERO, over.camera ?? camera)

  it('is zero when everything is on screen', () => {
    expect(shift({ x: 100, y: 60, w: 260, h: 100 })).toEqual({ dx: 0, dy: 0 })
  })

  it('moves by exactly what is missing', () => {
    expect(shift({ x: 100, y: 60, w: 330, h: 260 })).toEqual({ dx: -30, dy: -20 })
    expect(shift({ x: 100, y: -40, w: 200, h: 200 })).toEqual({ dx: 0, dy: 40 })
  })

  it('respects the insets and the scale', () => {
    const r = shift({ x: 100, y: 60, w: 260, h: 100 }, {
      insets: { top: 0, right: 50, bottom: 0, left: 0 },
      camera: { scale: 2, panX: -150, panY: -100 },
    })
    // the box is wider than the free area: the node's left edge stops at the inset
    expect(r).toEqual({ dx: -50, dy: 0 })
  })

  it('never pushes the node itself off screen', () => {
    // 1000px of children centred on the node: they fill the screen already
    expect(shift({ x: 100, y: -400, w: 200, h: 1000 })).toEqual({ dx: 0, dy: 0 })
    // children far to the right: stop when the node touches the left edge
    expect(shift({ x: 100, y: 90, w: 900, h: 20 }).dx).toBe(-100)
  })
})
