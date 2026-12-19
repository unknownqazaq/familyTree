/**
 * treeLayout.js
 *
 * Pure layout for the horizontal "accordion" tree: one column per depth,
 * pills stacked vertically, children groups centred on their parent.
 * Also viewport fitting and keyboard navigation over the placed nodes.
 */

import { visibilityBadge } from './permissions.js'

export const LAYOUT = {
  pillH: 32,
  rowStep: 40,
  colGap: 56,
  pad: 24,
  minPillW: 72,
  maxPillW: 240,
}

/**
 * Pill box model. TreePill.vue renders with these numbers (padding, gap and
 * fonts come from here), so the width estimate matches the rendered pill.
 */
export const PILL = {
  padLeft: 14,
  padRight: 12,
  /** Widest border of any kind (path pill: 2px) per side. */
  border: 2,
  /** Flex gap between label, badge and count/chevron. */
  gap: 6,
  /** Label font; the widest weight of any kind (path/selected: 600). */
  fontSize: 13,
  fontWeight: 600,
  countFontSize: 12,
  countFontWeight: 600,
  /** '›' at 16px. */
  chevronW: 10,
  badgeFontSize: 10,
  badgeFontWeight: 600,
  badgePadX: 6,
  badgeBorder: 1,
  /** Sub-pixel rounding safety. */
  slack: 2,
  /** Pure fallback (no canvas): generous per-character widths, px. */
  fallbackCharW: { label: 8.4, count: 7.6, badge: 6.6 },
  /** Fallback badge text length when no localized text is given. */
  fallbackBadgeChars: 12,
}

const COLLAPSED_COLUMN_W = 160

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)

const fallbackMeasure = (text, role) => [...String(text)].length * PILL.fallbackCharW[role]

/**
 * @typedef {Object} PillMeasureOptions
 * @property {(text: string, role: 'label'|'count'|'badge') => number} [measureText]
 *   rendered text width in px for the pill's fonts; a per-character estimate if absent
 * @property {(badge: 'pending'|'rejected'|'private') => string} [badgeText] localized badge text
 */

/**
 * Rendered pill width: padding + borders + label [+ gap + badge] [+ gap + count | chevron].
 * @param {string} label
 * @param {number|null} childCount
 * @param {boolean} hasChildren
 * @param {PillMeasureOptions & { badge?: string|null }} [options]
 * @returns {number}
 */
export function estimatePillWidth(label, childCount, hasChildren, { badge = null, measureText, badgeText } = {}) {
  const measure = measureText ?? fallbackMeasure
  let w = PILL.padLeft + PILL.padRight + 2 * PILL.border + PILL.slack + measure(String(label ?? ''), 'label')
  if (badge) {
    const text = badgeText?.(badge)
    const textW = text != null ? measure(text, 'badge') : PILL.fallbackBadgeChars * PILL.fallbackCharW.badge
    w += PILL.gap + textW + 2 * PILL.badgePadX + 2 * PILL.badgeBorder
  }
  if (childCount != null) w += PILL.gap + measure(String(childCount), 'count')
  else if (hasChildren) w += PILL.gap + PILL.chevronW
  return clamp(Math.ceil(w), LAYOUT.minPillW, LAYOUT.maxPillW)
}

/**
 * @param {import('./treeAccordion.js').VisibleNode[]} nodes any order
 * @param {PillMeasureOptions} [options] text measurement for pill widths
 * @returns {{ nodes: object[], edges: {from:*,to:*,d:string}[], columns: {depth:number,x:number,w:number}[], bounds: {x:number,y:number,w:number,h:number} }}
 */
export function layoutAccordion(nodes, options = {}) {
  const { pillH, rowStep, colGap, pad } = LAYOUT
  if (!nodes.length) return { nodes: [], edges: [], columns: [], bounds: { x: 0, y: 0, w: 0, h: 0 } }

  const widthOf = new Map(
    nodes.map((n) => [
      n.id,
      estimatePillWidth(n.label, n.childCount, n.hasChildren, { ...options, badge: visibilityBadge(n.person) }),
    ]),
  )

  const byDepth = new Map()
  nodes.forEach((n) => {
    if (!byDepth.has(n.depth)) byDepth.set(n.depth, [])
    byDepth.get(n.depth).push(n)
  })
  const depths = [...byDepth.keys()].sort((a, b) => a - b)

  const columns = []
  let x = pad
  depths.forEach((depth) => {
    const w = Math.max(...byDepth.get(depth).map((n) => widthOf.get(n.id)))
    columns.push({ depth, x, w })
    x += w + colGap
  })

  const placed = new Map()
  depths.forEach((depth, ci) => {
    const col = columns[ci]
    const members = byDepth.get(depth)
    const place = (n, y) => placed.set(n.id, { ...n, x: col.x, y, w: widthOf.get(n.id), h: pillH })

    if (ci === 0) {
      members.forEach((n, i) => place(n, i * rowStep))
      return
    }

    const groups = new Map()
    members.forEach((n) => {
      if (!groups.has(n.parentId)) groups.set(n.parentId, [])
      groups.get(n.parentId).push(n)
    })
    const parentY = (pid) => (placed.has(pid) ? placed.get(pid).y : Infinity)
    const ordered = [...groups.entries()].sort((a, b) => parentY(a[0]) - parentY(b[0]))

    let nextFree = -Infinity
    ordered.forEach(([pid, group]) => {
      const desired = placed.has(pid) ? placed.get(pid).y - ((group.length - 1) / 2) * rowStep : Number.isFinite(nextFree) ? nextFree : 0
      const start = Math.max(desired, nextFree)
      group.forEach((n, i) => place(n, start + i * rowStep))
      nextFree = start + (group.length - 1) * rowStep + rowStep
    })
  })

  const minTop = Math.min(...[...placed.values()].map((n) => n.y - pillH / 2))
  const shift = pad - minTop
  const out = nodes.map((n) => {
    const p = placed.get(n.id)
    return { ...p, y: p.y + shift }
  })
  const outById = new Map(out.map((n) => [n.id, n]))

  const edges = []
  out.forEach((c) => {
    const p = outById.get(c.parentId)
    if (!p) return
    const sx = p.x + p.w
    const mx = (sx + c.x) / 2
    edges.push({ from: p.id, to: c.id, d: `M${sx},${p.y} C${mx},${p.y} ${mx},${c.y} ${c.x},${c.y}` })
  })

  const right = Math.max(...out.map((n) => n.x + n.w))
  const bottom = Math.max(...out.map((n) => n.y + pillH / 2))
  return { nodes: out, edges, columns, bounds: { x: 0, y: 0, w: right + pad, h: bottom + pad } }
}

/**
 * Smallest number of leading path columns to fold into the "collapsed" pill so
 * the remaining columns fit the viewport at `minScale`.
 */
export function chooseCollapseDepth(columns, pathLength, viewportWidth, minScale) {
  const { colGap, pad } = LAYOUT
  const last = Math.max(pathLength - 1, 0)
  for (let k = 0; k <= last; k++) {
    const rest = columns.filter((c) => c.depth >= k)
    const sum = rest.reduce((s, c) => s + c.w, 0)
    const gaps = colGap * Math.max(rest.length - 1, 0)
    const collapsed = k > 0 ? COLLAPSED_COLUMN_W + colGap : 0
    if ((sum + gaps + collapsed + 2 * pad) * minScale <= viewportWidth) return k
  }
  return last
}

/** Scene-space box around the path, the selected node and its children. */
export function focusBox(layout, selectedId) {
  if (selectedId == null) return layout.bounds
  const focus = layout.nodes.filter(
    (n) => n.kind === 'path' || n.kind === 'selected' || n.kind === 'collapsed' || n.parentId === selectedId,
  )
  if (!layout.nodes.some((n) => n.id === selectedId) || !focus.length) return layout.bounds
  const x0 = Math.min(...focus.map((n) => n.x))
  const x1 = Math.max(...focus.map((n) => n.x + n.w))
  const y0 = Math.min(...focus.map((n) => n.y - n.h / 2))
  const y1 = Math.max(...focus.map((n) => n.y + n.h / 2))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** screen = scene * scale + pan */
export function fitToBox(
  box,
  viewport,
  insets,
  limits = { minScale: 0.75, maxScale: 1.25 },
  anchor,
) {
  const availW = viewport.width - insets.left - insets.right
  const availH = viewport.height - insets.top - insets.bottom
  const fitW = box.w > 0 ? availW / box.w : Infinity
  const fitH = box.h > 0 ? availH / box.h : Infinity
  const raw = Math.min(fitW, fitH)
  const scale = clamp(raw, limits.minScale, limits.maxScale)

  const cx = insets.left + availW / 2
  const cy = insets.top + availH / 2
  const focus =
    anchor && raw <= limits.minScale ? anchor : { x: box.x + box.w / 2, y: box.y + box.h / 2 }
  return { scale, panX: cx - focus.x * scale, panY: cy - focus.y * scale }
}

/**
 * Arrow-key navigation: Left = parent, Right = topmost child,
 * Up/Down = neighbour in the same column.
 */
export function nextFocusId(key, currentId, placedNodes) {
  const cur = placedNodes.find((n) => n.id === currentId)
  if (!cur) return null
  switch (key) {
    case 'ArrowLeft': {
      const p = placedNodes.find((n) => n.id === cur.parentId)
      return p ? p.id : null
    }
    case 'ArrowRight': {
      const kids = placedNodes.filter((n) => n.parentId === cur.id)
      return kids.length ? kids.reduce((a, b) => (b.y < a.y ? b : a)).id : null
    }
    case 'ArrowUp': {
      const above = placedNodes.filter((n) => n.depth === cur.depth && n.y < cur.y)
      return above.length ? above.reduce((a, b) => (b.y > a.y ? b : a)).id : null
    }
    case 'ArrowDown': {
      const below = placedNodes.filter((n) => n.depth === cur.depth && n.y > cur.y)
      return below.length ? below.reduce((a, b) => (b.y < a.y ? b : a)).id : null
    }
    default:
      return null
  }
}
