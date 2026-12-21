/**
 * treeLayout.js
 *
 * Pure layout for the horizontal "accordion" tree (board «Дерево A»): one
 * column per depth, every pill of a column as wide as the column, pills
 * stacked vertically, every parent centred on its children, branches of
 * different parents in their own rows, smooth edges. Also viewport fitting
 * and keyboard navigation.
 */

import { visibilityBadge } from './permissions.js'

export const LAYOUT = {
  pillH: 32,
  rowStep: 38,
  /** Height of a branch-mother label row (two rows when she has no sons yet). */
  motherH: 25,
  /** Extra space above the 2nd and later branch-mother groups of a column. */
  groupGap: 19,
  /** Least vertical gap between the children of different parents. */
  branchGap: 16,
  /** Between columns; the edges run in it. */
  colGap: 56,
  pad: 24,
  /** Desktop minimum column width (board: 170–190 even for short names). */
  minPillW: 170,
  /** Minimum on a narrow viewport (TreePage passes it as options.minPillW). */
  phoneMinPillW: 120,
  maxPillW: 240,
  /** Screen strip at the canvas top holding the «N колено» labels; fits stay below it. */
  labelStripH: 40,
}

/**
 * Pill box model. TreePill.vue renders with these numbers (padding, gap and
 * fonts come from here), so the width estimate matches the rendered pill.
 */
export const PILL = {
  padLeft: 12,
  padRight: 12,
  /** Widest border of any kind (path pill: 2px) per side. */
  border: 2,
  /** Flex gap between label, badge and the end group (count, chevron). */
  gap: 6,
  /** Label font; the widest weight of any kind (selected: 700). */
  fontSize: 14,
  fontWeight: 700,
  countFontSize: 12,
  countFontWeight: 600,
  /** Gap between the count and '›' in the end group. */
  endGap: 3,
  /** '›' at 12px (count font), rounded up. */
  chevronW: 7,
  badgeFontSize: 10,
  badgeFontWeight: 600,
  badgePadX: 6,
  badgeBorder: 1,
  /** Sub-pixel rounding safety. */
  slack: 2,
  /** Pure fallback (no canvas): generous per-character widths, px. */
  fallbackCharW: { label: 9, count: 7.6, badge: 6.6 },
  /** Fallback badge text length when no localized text is given. */
  fallbackBadgeChars: 12,
}

/**
 * Branch-mother label box model (MotherLabel.vue renders with these numbers):
 * the name in a dashed chip, then «— мать ветки». The whole text is measured
 * with the pill label font (14px/600), wider than the rendered 12px, so the
 * estimate never cuts the text.
 */
export const MOTHER = {
  /** Chip padding: 2px 8px. */
  padX: 8,
  padY: 2,
  /** Widest chip border (on the path / selected: 2px) per side. */
  border: 2,
  /** Between the chip and the suffix. */
  gap: 6,
  fontSize: 12,
  /** Chip line height; chip height = lineH + 2 * padY + 2 * border(1px). */
  lineH: 14,
  slack: 2,
  /** Fallback suffix length (« — мать ветки») when no localized text is given. */
  fallbackSuffixChars: 14,
}

/** Typical width of the «Алаш › … › X» column (its label is not known before collapsing). */
const COLLAPSED_COLUMN_W = 180

/** Width chooseCollapseDepth reserves for the collapsed column: never under the column minimum. */
export const collapsedColumnW = ({ minPillW = LAYOUT.minPillW } = {}) => Math.max(COLLAPSED_COLUMN_W, minPillW)

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)

const fallbackMeasure = (text, role) => [...String(text)].length * PILL.fallbackCharW[role]

/**
 * @typedef {Object} PillMeasureOptions
 * @property {(text: string, role: 'label'|'count'|'badge') => number} [measureText]
 *   rendered text width in px for the pill's fonts; a per-character estimate if absent
 * @property {(badge: 'pending'|'rejected'|'private') => string} [badgeText] localized badge text
 * @property {(name: string) => string} [motherText] localized «{name} — мать ветки»
 * @property {() => string} [noSonsText] localized «сыновей пока нет»
 * @property {number} [minPillW] minimum column width (LAYOUT.minPillW; phones pass LAYOUT.phoneMinPillW)
 */

/**
 * What the pill shows at its end: the child count (when known and > 0) and
 * '›' (the node has children and is not open). TreePill renders the same.
 * @param {number|null} childCount
 * @param {boolean} hasChildren
 * @param {boolean} open the node's children are shown (path / selected / collapsed)
 */
export function pillEnd(childCount, hasChildren, open) {
  return { count: childCount > 0 ? childCount : null, chevron: Boolean(hasChildren) && !open }
}

const OPEN_KINDS = new Set(['path', 'selected', 'collapsed'])
/** The node's children are on screen: no '›' on it. Without `open` the kind decides. */
export const isOpenNode = (node) => node.open ?? OPEN_KINDS.has(node.kind)

/**
 * Natural pill width: padding + borders + label [+ gap + badge] [+ gap + count [+ › ]].
 * The column takes the widest of these; every pill of the column gets it.
 * @param {string} label
 * @param {number|null} childCount
 * @param {boolean} hasChildren
 * @param {PillMeasureOptions & { badge?: string|null, open?: boolean }} [options]
 * @returns {number}
 */
export function estimatePillWidth(
  label,
  childCount,
  hasChildren,
  { badge = null, measureText, badgeText, open = false, minPillW = LAYOUT.minPillW } = {},
) {
  const measure = measureText ?? fallbackMeasure
  let w = PILL.padLeft + PILL.padRight + 2 * PILL.border + PILL.slack + measure(String(label ?? ''), 'label')
  if (badge) {
    const text = badgeText?.(badge)
    const textW = text != null ? measure(text, 'badge') : PILL.fallbackBadgeChars * PILL.fallbackCharW.badge
    w += PILL.gap + textW + 2 * PILL.badgePadX + 2 * PILL.badgeBorder
  }
  const end = pillEnd(childCount, hasChildren, open)
  if (end.count != null || end.chevron) w += PILL.gap
  if (end.count != null) w += measure(String(end.count), 'count')
  if (end.count != null && end.chevron) w += PILL.endGap
  if (end.chevron) w += PILL.chevronW
  return clamp(Math.ceil(w), minPillW, LAYOUT.maxPillW)
}

/**
 * Natural width of a branch-mother label: the widest of its one or two lines
 * (chip + gap + suffix; «сыновей пока нет»).
 * @param {{ label: string, empty?: boolean }} node
 * @param {PillMeasureOptions} [options]
 * @returns {number}
 */
export function estimateMotherWidth(node, { measureText, motherText, noSonsText } = {}) {
  const measure = measureText ?? fallbackMeasure
  const text = motherText?.(node.label)
  let textW =
    text != null
      ? measure(text, 'label')
      : measure(String(node.label ?? ''), 'label') + MOTHER.fallbackSuffixChars * PILL.fallbackCharW.label
  if (node.empty) {
    const second = noSonsText?.()
    textW = Math.max(textW, second != null ? measure(second, 'label') : 0)
  }
  return Math.min(
    Math.ceil(textW + 2 * MOTHER.padX + 2 * MOTHER.border + MOTHER.gap + MOTHER.slack),
    LAYOUT.maxPillW,
  )
}

/** Vertical extent of a node: a pill, or a mother label of one or two rows. */
const heightOf = (n) => (n.kind === 'mother' ? (n.empty ? 2 : 1) * LAYOUT.motherH : LAYOUT.pillH)
/** Distance from this node's top to the next node's top in the same group. */
const stepOf = (n) => (n.kind === 'mother' ? heightOf(n) : LAYOUT.rowStep)

/**
 * Tops of all nodes (any origin), as a Map id → top.
 *
 * Every subtree is measured as vertical spans per depth. Siblings stand one
 * step apart (a label right on its first son, groupGap above every label but
 * a leading one) and move further apart only where their subtrees would come
 * closer than branchGap in some deeper column. A parent is centred on its
 * children, labels included.
 */
function layoutRows(nodes) {
  const ids = new Set(nodes.map((n) => n.id))
  const childrenOf = new Map()
  const topLevel = []
  nodes.forEach((n) => {
    if (!ids.has(n.parentId)) topLevel.push(n)
    else if (childrenOf.has(n.parentId)) childrenOf.get(n.parentId).push(n)
    else childrenOf.set(n.parentId, [n])
  })

  /** Node id → its children's tops, relative to its own top. */
  const childTops = new Map()

  // Spans are relative to the top of the group's first node.
  function stackGroup(group) {
    const tops = []
    const spans = new Map()
    group.forEach((n, i) => {
      const prev = group[i - 1]
      const sub = subtreeSpans(n)
      const step = prev ? tops[i - 1] + stepOf(prev) + (n.kind === 'mother' ? LAYOUT.groupGap : 0) : 0
      let top = step
      sub.forEach((s, depth) => {
        if (depth !== n.depth && spans.has(depth)) {
          top = Math.max(top, spans.get(depth).bottom + LAYOUT.branchGap - s.top)
        }
      })
      if (prev?.kind === 'mother') tops[i - 1] += top - step
      tops.push(top)
      sub.forEach((s, depth) => {
        const all = spans.get(depth)
        spans.set(depth, {
          top: Math.min(all?.top ?? Infinity, top + s.top),
          bottom: Math.max(all?.bottom ?? -Infinity, top + s.bottom),
        })
      })
    })
    return { tops, spans, extent: tops[tops.length - 1] + heightOf(group[group.length - 1]) }
  }

  // Spans are relative to the node's own top.
  function subtreeSpans(n) {
    const h = heightOf(n)
    const spans = new Map([[n.depth, { top: 0, bottom: h }]])
    const children = childrenOf.get(n.id)
    if (!children) return spans
    const group = stackGroup(children)
    const offset = (h - group.extent) / 2
    childTops.set(n.id, group.tops.map((top) => top + offset))
    group.spans.forEach((s, depth) => spans.set(depth, { top: s.top + offset, bottom: s.bottom + offset }))
    return spans
  }

  const result = new Map()
  const place = (n, top) => {
    result.set(n.id, top)
    childrenOf.get(n.id)?.forEach((c, i) => place(c, top + childTops.get(n.id)[i]))
  }
  const { tops } = stackGroup(topLevel)
  topLevel.forEach((n, i) => place(n, tops[i]))
  return result
}

/** A smooth edge: leaves the parent and enters the child horizontally. */
export function edgePath(x1, y1, x2, y2) {
  const mx = (x1 + x2) / 2
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`
}

/**
 * @param {import('./treeAccordion.js').VisibleNode[]} nodes any order
 * @param {PillMeasureOptions} [options] text measurement for pill widths
 * @returns {{ nodes: object[], edges: {from:*,to:*,d:string}[], columns: {depth:number,x:number,w:number,band:boolean}[], bounds: {x:number,y:number,w:number,h:number} }}
 *   Every node gets `w` = its column's width. `band`: the column is shaded
 *   (every other one, starting with the first). Edges: see edgePath.
 */
export function layoutAccordion(nodes, options = {}) {
  const { colGap, pad } = LAYOUT
  if (!nodes.length) return { nodes: [], edges: [], columns: [], bounds: { x: 0, y: 0, w: 0, h: 0 } }

  const widthOf = new Map(
    nodes.map((n) => [
      n.id,
      n.kind === 'mother'
        ? estimateMotherWidth(n, options)
        : estimatePillWidth(n.label, n.childCount, n.hasChildren, {
            ...options,
            badge: visibilityBadge(n.person),
            open: isOpenNode(n),
          }),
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
  depths.forEach((depth, i) => {
    const w = clamp(
      Math.max(...byDepth.get(depth).map((n) => widthOf.get(n.id))),
      options.minPillW ?? LAYOUT.minPillW,
      LAYOUT.maxPillW,
    )
    columns.push({ depth, x, w, band: i % 2 === 0 })
    x += w + colGap
  })

  // y is the node's centre.
  const rowTops = layoutRows(nodes)
  const shift = pad - Math.min(...rowTops.values())
  const columnAt = new Map(columns.map((c) => [c.depth, c]))
  const out = nodes.map((n) => {
    const { x, w } = columnAt.get(n.depth)
    const h = heightOf(n)
    return { ...n, x, y: rowTops.get(n.id) + shift + h / 2, w, h }
  })
  const outById = new Map(out.map((n) => [n.id, n]))

  // No edges to labels: the husband's edges go straight to the sons. Edges in
  // one gap share their x range, so with branches in order they never cross.
  const edges = []
  out.forEach((c) => {
    if (c.kind === 'mother') return
    const p = outById.get(c.parentId)
    if (p) edges.push({ from: p.id, to: c.id, d: edgePath(p.x + p.w, p.y, c.x, c.y) })
  })

  const right = Math.max(...out.map((n) => n.x + n.w))
  const bottom = Math.max(...out.map((n) => n.y + n.h / 2))
  return { nodes: out, edges, columns, bounds: { x: 0, y: 0, w: right + pad, h: bottom + pad } }
}

/**
 * Smallest number of leading path columns to fold into the "collapsed" pill so
 * the remaining columns fit the viewport at `minScale`.
 */
export function chooseCollapseDepth(columns, pathLength, viewportWidth, minScale, options = {}) {
  const { colGap, pad } = LAYOUT
  const last = Math.max(pathLength - 1, 0)
  for (let k = 0; k <= last; k++) {
    const rest = columns.filter((c) => c.depth >= k)
    const sum = rest.reduce((s, c) => s + c.w, 0)
    const gaps = colGap * Math.max(rest.length - 1, 0)
    const collapsed = k > 0 ? collapsedColumnW(options) + colGap : 0
    if ((sum + gaps + collapsed + 2 * pad) * minScale <= viewportWidth) return k
  }
  return last
}

/**
 * Scene-space box around the path, the selected node, its siblings (its whole
 * column group, mother labels included; for a root, the other roots) and its
 * children.
 */
export function focusBox(layout, selectedId) {
  if (selectedId == null) return layout.bounds
  const selected = layout.nodes.find((n) => n.id === selectedId)
  // A selected root's siblings are the other visible roots (parentId null).
  const siblingOf = (n) => !!selected && n.parentId === selected.parentId
  const focus = layout.nodes.filter(
    (n) =>
      n.kind === 'path' || n.kind === 'selected' || n.kind === 'collapsed' || n.parentId === selectedId || siblingOf(n),
  )
  if (!selected || !focus.length) return layout.bounds
  const x0 = Math.min(...focus.map((n) => n.x))
  const x1 = Math.max(...focus.map((n) => n.x + n.w))
  const y0 = Math.min(...focus.map((n) => n.y - n.h / 2))
  const y1 = Math.max(...focus.map((n) => n.y + n.h / 2))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * Scene-space box around the selected node and its children: what a fit too
 * narrow for the whole focusBox keeps on screen. Null without a selection.
 */
export function coreBox(layout, selectedId) {
  const selected = selectedId == null ? null : layout.nodes.find((n) => n.id === selectedId)
  if (!selected) return null
  const core = layout.nodes.filter((n) => n === selected || n.parentId === selectedId)
  const x0 = Math.min(...core.map((n) => n.x))
  const x1 = Math.max(...core.map((n) => n.x + n.w))
  const y0 = Math.min(...core.map((n) => n.y - n.h / 2))
  const y1 = Math.max(...core.map((n) => n.y + n.h / 2))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * screen = scene * scale + pan
 *
 * `anchor` ({ x, y } scene point, optional `core` box from coreBox): used when
 * even `limits.minScale` cannot fit the box. An overflowing axis is centred on
 * the anchor; with a `core`, the horizontal axis instead keeps the core on
 * screen: its right edge at the right inset when it fits (so the ancestors
 * fill the room on the left), else its left edge at the left inset.
 */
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
  // Clamped to the minimum scale: an axis the box still fits on stays centred
  // on the box (so a tall-enough tree starts below insets.top, under the
  // label strip); an axis it overflows is centred on the anchor.
  const useAnchor = Boolean(anchor) && raw <= limits.minScale
  const overflowX = useAnchor && box.w * scale > availW
  const focusY = useAnchor && box.h * scale > availH ? anchor.y : box.y + box.h / 2
  const panY = cy - focusY * scale
  if (overflowX && anchor.core) {
    const { core } = anchor
    const panX =
      core.w * scale <= availW
        ? insets.left + availW - (core.x + core.w) * scale
        : insets.left - core.x * scale
    return { scale, panX, panY }
  }
  const focusX = overflowX ? anchor.x : box.x + box.w / 2
  return { scale, panX: cx - focusX * scale, panY }
}

/**
 * Least screen shift of one axis that brings [boxLo, boxHi] into [lo, hi]
 * (fills it, when the box is longer) and keeps [nodeLo, nodeHi] inside.
 */
function axisShift(boxLo, boxHi, nodeLo, nodeHi, lo, hi) {
  const toLo = lo - boxLo
  const toHi = hi - boxHi
  // between the two ends nothing is missing, or nothing more can be shown
  let d = clamp(0, Math.min(toLo, toHi), Math.max(toLo, toHi))
  if (nodeHi + d > hi) d = hi - nodeHi
  if (nodeLo + d < lo) d = lo - nodeLo
  return d
}

/**
 * Least pan (screen px) that shows `box` (scene space: a node and its
 * children) in the viewport minus insets without losing the node itself.
 * @param {{x:number,y:number,w:number,h:number}} node placed node (y = centre)
 * @param {{ scale: number, panX: number, panY: number }} camera
 * @returns {{ dx: number, dy: number }}
 */
export function revealShift(node, box, viewport, insets, { scale, panX, panY }) {
  const sx = (x) => x * scale + panX
  const sy = (y) => y * scale + panY
  return {
    dx: axisShift(sx(box.x), sx(box.x + box.w), sx(node.x), sx(node.x + node.w), insets.left, viewport.width - insets.right),
    dy: axisShift(
      sy(box.y), sy(box.y + box.h), sy(node.y - node.h / 2), sy(node.y + node.h / 2),
      insets.top, viewport.height - insets.bottom,
    ),
  }
}

/**
 * Arrow-key navigation: Left = parent, Right = topmost child,
 * Up/Down = neighbour in the same column. People only: branch-mother labels
 * are skipped (they are links, reached with Tab).
 */
export function nextFocusId(key, currentId, allNodes) {
  const placedNodes = allNodes.filter((n) => n.kind !== 'mother')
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
