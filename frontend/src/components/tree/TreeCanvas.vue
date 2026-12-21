<template>
  <div
    ref="viewportRef"
    class="tree-canvas"
    :class="{ 'tree-canvas--dragging': isDragging }"
    role="group"
    :aria-label="t('tree.familyGraph')"
    @scroll="resetNativeScroll"
  >
    <!-- Column bands (under the pills) and «N колено» labels (a strip above
         them): screen space, they follow the horizontal pan and zoom but stay
         pinned to the top. -->
    <div class="tree-canvas__bands" :class="stripsClass" aria-hidden="true">
      <div
        v-for="c in columnStrips"
        :key="`band-${c.depth}`"
        class="tree-canvas__band"
        :class="{ 'tree-canvas__band--fill': c.band }"
        :style="c.style"
      ></div>
    </div>

    <div
      ref="sceneRef"
      class="tree-canvas__scene"
      :class="{ 'tree-canvas__scene--animate': animating }"
      :style="sceneStyle"
      @transitionend.self="animating = false"
    >
      <svg
        class="tree-canvas__edges"
        :width="bounds.w"
        :height="bounds.h"
        :viewBox="`0 0 ${bounds.w} ${bounds.h}`"
        aria-hidden="true"
        focusable="false"
      >
        <g ref="ghostEdgesRef"></g>
        <path v-for="e in edges" :key="`${e.from}-${e.to}`" :data-edge="`${e.from}-${e.to}`" :d="e.d" />
      </svg>

      <!-- Filled by useTreeMotion with clones of the nodes that are going away. -->
      <div ref="ghostNodesRef" class="tree-canvas__ghosts" aria-hidden="true" inert></div>

      <TreePill
        v-for="n in pills"
        :key="n.id"
        :node="n"
        :focused="n.id === focusedId"
        :style="{ left: `${n.x}px`, top: `${n.y - n.h / 2}px` }"
        @select="onPillSelect"
        @focus="onPillFocus"
        @keydown="onPillKeydown($event, n.id)"
      />

      <!-- Branch mothers: links in the Tab order, outside the arrow-key roving. -->
      <MotherLabel
        v-for="n in mothers"
        :key="`mother-${n.id}`"
        :node="n"
        :can-navigate="clickAllowed"
        :style="{ left: `${n.x}px`, top: `${n.y - n.h / 2}px` }"
        @focus="ensureVisible"
      />
    </div>

    <div class="tree-canvas__labels" :class="stripsClass" aria-hidden="true">
      <div
        v-for="c in columnStrips"
        :key="`gen-${c.depth}`"
        class="tree-canvas__generation"
        :class="{ 'tree-canvas__generation--fill': c.band }"
        :style="{ ...c.style, height: `${LAYOUT.labelStripH}px`, '--strip-bg': c.band ? BAND_STRIP_BG : PLAIN_STRIP_BG }"
      >
        {{ c.collapsed ? '' : t('tree.generation', { n: c.depth + 1 }) }}
      </div>
    </div>
  </div>
</template>

<script setup>
/**
 * Full-screen pan/zoom canvas for the accordion tree.
 * Scene transform: screen = scene * zoomScale + pan (see fitToBox).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import TreePill from './TreePill.vue'
import MotherLabel from './MotherLabel.vue'
import { MOTION_MS, useTreeMotion } from '../../composables/useTreeMotion.js'
import { useViewportGestures } from '../../composables/useViewportGestures.js'
import { LAYOUT, coreBox, fitToBox, focusBox, nextFocusId, revealShift } from '../../utils/treeLayout.js'

const EMPTY_LAYOUT = { nodes: [], edges: [], columns: [], bounds: { x: 0, y: 0, w: 0, h: 0 } }
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }
const FIT_ANIMATION_MS = 250
/** Label strip cells are opaque (pills slide under them); a banded column keeps its tint. */
const PLAIN_STRIP_BG = 'var(--tree-bg)'
const BAND_STRIP_BG = 'linear-gradient(var(--tree-band), var(--tree-band)), var(--tree-bg)'
const ARROW_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

const props = defineProps({
  /** Result of layoutAccordion(). */
  layout: {
    type: Object,
    default: () => ({ nodes: [], edges: [], columns: [], bounds: { x: 0, y: 0, w: 0, h: 0 } }),
  },
  selectedId: { type: [Number, String], default: null },
  /** Screen areas covered by overlays (header, card, sheet) that fit() avoids. */
  insets: { type: Object, default: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) },
})

const emit = defineEmits(['select', 'expand-collapsed'])
const { t } = useI18n()

const viewportRef = ref(null)
const sceneRef = ref(null)
const ghostNodesRef = ref(null)
const ghostEdgesRef = ref(null)
const nodes = computed(() => props.layout?.nodes ?? [])
const edges = computed(() => props.layout?.edges ?? [])
const bounds = computed(() => props.layout?.bounds ?? EMPTY_LAYOUT.bounds)
const nodeById = computed(() => new Map(nodes.value.map((n) => [n.id, n])))
/** People (and the collapsed pill); wives are `mother` labels drawn separately. */
const pills = computed(() => nodes.value.filter((n) => n.kind !== 'mother'))
const mothers = computed(() => nodes.value.filter((n) => n.kind === 'mother'))
const pillById = computed(() => new Map(pills.value.map((n) => [n.id, n])))

const {
  zoomScale,
  panX,
  panY,
  isDragging,
  suppressNodeClickUntil,
  handleViewportMouseDown,
  handleWindowMouseMove,
  handleWindowMouseUp,
  handleViewportTouchStart,
  handleViewportTouchMove,
  handleViewportTouchEnd,
  handleViewportWheel,
  shiftPan,
  stopViewportDrag,
  stopTouchGesture,
} = useViewportGestures({
  viewportRef,
  isInteractionEnabled: () => Boolean(viewportRef.value) && nodes.value.length > 0,
})

const sceneStyle = computed(() => ({
  width: `${bounds.value.w}px`,
  height: `${bounds.value.h}px`,
  transform: `translate(${panX.value}px, ${panY.value}px) scale(${zoomScale.value})`,
}))

/**
 * One strip per column: the column plus half the gap on each side (strips
 * touch), mapped to screen x with the scene's scale and pan. Only x: the
 * band spans the viewport height and the label sits at its top.
 */
const columnStrips = computed(() => {
  const s = zoomScale.value
  const nodes = props.layout?.nodes ?? []
  return (props.layout?.columns ?? []).map((c) => ({
    depth: c.depth,
    // «Алаш › … › X» stands for generations 1–k: it gets no «N колено» label.
    collapsed: nodes.some((n) => n.kind === 'collapsed' && n.depth === c.depth),
    band: c.band,
    style: { left: `${(c.x - LAYOUT.colGap / 2) * s + panX.value}px`, width: `${(c.w + LAYOUT.colGap) * s}px` },
  }))
})

// ─── Programmatic transform (fit / keep focus visible), animated ─────────────
const animating = ref(false)
let animationTimer = null
/** The strips slide along with a layout motion (the scene itself has jumped). */
const stripsMoving = ref(false)
let stripsTimer = null
const stripsClass = computed(() => ({
  'tree-canvas__strips--animate': animating.value,
  'tree-canvas__strips--motion': stripsMoving.value && !animating.value,
}))

function stopAnimation() {
  clearTimeout(animationTimer)
  clearTimeout(stripsTimer)
  animationTimer = null
  animating.value = false
  stripsMoving.value = false
}

function animateTo(scale, x, y) {
  stopAnimation()
  animating.value = true
  // Fallback in case transitionend never fires (reduced motion, no change).
  animationTimer = setTimeout(stopAnimation, FIT_ANIMATION_MS + 50)
  zoomScale.value = scale
  panX.value = x
  panY.value = y
}

function viewportSize() {
  const rect = viewportRef.value?.getBoundingClientRect()
  return { width: rect?.width ?? 0, height: rect?.height ?? 0 }
}

// A fit requested mid-gesture (e.g. children loaded while the user drags)
// would fight the drag/pinch math, so it waits until the gesture ends.
const touchActive = ref(false)
const gestureActive = computed(() => isDragging.value || touchActive.value)
let pendingFit = false

function fit() {
  if (gestureActive.value) {
    pendingFit = true
    return
  }
  pendingFit = false
  fitDue = false
  if (!viewportRef.value || !nodes.value.length) return
  const viewport = viewportSize()
  if (!viewport.width || !viewport.height) return
  const selected = pillById.value.get(props.selectedId)
  const anchor = selected
    ? { x: selected.x + selected.w / 2, y: selected.y, core: coreBox(props.layout, props.selectedId) }
    : undefined
  const { scale, panX: x, panY: y } = fitToBox(
    focusBox(props.layout, props.selectedId),
    viewport,
    props.insets ?? ZERO_INSETS,
    undefined,
    anchor,
  )
  animateTo(scale, x, y)
}

/** Screen shift that shows `box` (default: the node itself) without losing the node. */
function shiftToReveal(n, box = { x: n.x, y: n.y - n.h / 2, w: n.w, h: n.h }) {
  const viewport = viewportSize()
  if (!viewport.width || !viewport.height || gestureActive.value) return { dx: 0, dy: 0 }
  return revealShift(n, box, viewport, props.insets ?? ZERO_INSETS, {
    scale: zoomScale.value,
    panX: panX.value,
    panY: panY.value,
  })
}

/** Pan just enough to bring a node inside the viewport minus insets. */
function ensureVisible(id) {
  const n = nodeById.value.get(id)
  if (!n) return
  const { dx, dy } = shiftToReveal(n)
  if (dx || dy) animateTo(zoomScale.value, panX.value + dx, panY.value + dy)
}

// ─── Holding the clicked node in place ───────────────────────────────────────
// After a click the layout may change several times (the branch opens, the
// person gets selected, children arrive). The clicked node stays where it is
// on screen until release(): the page calls it when the selection changes by
// other means (search, a link, the breadcrumb), which fits the view instead.
/** { id, panned }: the clicked node; whether the user has moved the view since. */
let hold = null
/** The next layout, even an identical one, must be fitted. */
let fitDue = false

function release() {
  hold = null
  fitDue = true
}

/** The node and its visible children, scene space. */
function branchBox(n) {
  const all = nodes.value.filter((c) => c.id === n.id || c.parentId === n.id)
  const x = Math.min(...all.map((c) => c.x))
  const y = Math.min(...all.map((c) => c.y - c.h / 2))
  return {
    x,
    y,
    w: Math.max(...all.map((c) => c.x + c.w)) - x,
    h: Math.max(...all.map((c) => c.y + c.h / 2)) - y,
  }
}

/** What the clicked branch still needs; nothing once the user has moved the view. */
const revealHeld = (n) => (hold.panned ? { dx: 0, dy: 0 } : shiftToReveal(n, branchBox(n)))

/** The camera as drawn right now: mid-transition it is not zoomScale/pan yet. */
function drawnCamera() {
  const target = { s: zoomScale.value, x: panX.value, y: panY.value }
  if (!animating.value || !sceneRef.value) return target
  const matrix = /^matrix\(([^)]+)\)$/.exec(getComputedStyle(sceneRef.value).transform)
  if (!matrix) return target
  const [s, , , , x, y] = matrix[1].split(',').map(Number)
  return { s, x, y }
}

const motion = useTreeMotion({ sceneRef, ghostNodesRef, ghostEdgesRef })

const sameGeometry = (a, b) =>
  a.nodes.length === b.nodes.length &&
  a.nodes.every((n, i) => {
    const m = b.nodes[i]
    return n.id === m.id && n.parentId === m.parentId && n.x === m.x && n.y === m.y && n.w === m.w && n.h === m.h
  })

/** The layout the camera was last set for. */
let shown = props.layout ?? EMPTY_LAYOUT
let captured = false

watch(
  () => props.layout,
  async (layout) => {
    const next = layout ?? EMPTY_LAYOUT
    // New data in the same places (a count arrived): nothing moves, and a
    // motion already running is left alone.
    if (!sameGeometry(shown, next)) {
      motion.capture(shown, next)
      captured = true
    }
    await nextTick()
    if (!viewportRef.value || props.layout !== layout) return // a newer layout takes over
    const moved = captured
    const prev = shown
    captured = false
    shown = next

    const from = hold && prev.nodes.find((n) => n.id === hold.id)
    const to = hold && next.nodes.find((n) => n.id === hold.id)
    if (!from || !to) {
      if (moved) motion.play(next)
      if (moved || fitDue) fit()
      return
    }
    const s = zoomScale.value
    const dx = (from.x - to.x) * s
    const dy = (from.y - to.y) * s
    const before = drawnCamera()
    if (moved) stopAnimation()
    shiftPan(dx, dy)
    const reveal = revealHeld(to)
    if (!moved && !reveal.dx && !reveal.dy) return
    if (!moved) {
      animateTo(s, panX.value + reveal.dx, panY.value + reveal.dy)
      return
    }
    shiftPan(reveal.dx, reveal.dy)
    motion.play(next, ({ x, y }) => ({
      x: (x * before.s + before.x - panX.value) / s,
      y: (y * before.s + before.y - panY.value) / s,
    }))
    stripsMoving.value = true
    stripsTimer = setTimeout(stopAnimation, MOTION_MS + 50)
  },
)

watch(gestureActive, (active) => {
  if (!active && pendingFit) fit()
})

// ─── Roving tabindex ─────────────────────────────────────────────────────────
const focusedId = ref(null)

function defaultFocusId() {
  if (pillById.value.has(props.selectedId)) return props.selectedId
  return pills.value[0]?.id ?? null
}

watch(
  [() => props.selectedId, nodes],
  async ([selectedId], [prevSelectedId] = []) => {
    if (selectedId === prevSelectedId && pillById.value.has(focusedId.value)) return
    const next = defaultFocusId()
    if (next === focusedId.value) return
    // Runs before the DOM update: if a pill of ours holds DOM focus (e.g. the
    // collapsed pill activated by keyboard), carry focus to the new tab stop.
    const hadFocus = Boolean(viewportRef.value?.contains(document.activeElement))
    focusedId.value = next
    if (!hadFocus || next == null) return
    await nextTick()
    viewportRef.value?.querySelector(`[data-node-id="${next}"]`)?.focus({ preventScroll: true })
  },
  { immediate: true },
)

function onPillFocus(id) {
  focusedId.value = id
  ensureVisible(id)
}

async function onPillKeydown(event, id) {
  if (!ARROW_KEYS.has(event.key)) return
  event.preventDefault()
  const next = nextFocusId(event.key, id, nodes.value)
  if (next == null) return
  focusedId.value = next
  await nextTick()
  const el = viewportRef.value?.querySelector(`[data-node-id="${next}"]`)
  // The pill's focus event pans it into view (onPillFocus → ensureVisible).
  el?.focus({ preventScroll: true })
}

// ─── Clicks ──────────────────────────────────────────────────────────────────
/** False right after a drag/pinch: its closing click must not act on a node. */
const clickAllowed = () => Date.now() >= suppressNodeClickUntil.value

function onPillSelect(id) {
  if (!clickAllowed()) return
  const n = nodeById.value.get(id)
  if (!n) return
  if (n.kind === 'collapsed') {
    release()
    emit('expand-collapsed', n.collapsedIds)
    return
  }
  hold = { id, panned: false }
  emit('select', id)
}

// The viewport is overflow:hidden, but focus() / scrollIntoView can still
// scroll it natively, which would fight the transform-based pan.
function resetNativeScroll() {
  const vp = viewportRef.value
  if (vp && (vp.scrollLeft || vp.scrollTop)) {
    vp.scrollLeft = 0
    vp.scrollTop = 0
  }
}

// ─── Gesture wiring ──────────────────────────────────────────────────────────
/** The user takes over the camera. */
function takeOver() {
  stopAnimation()
  if (hold) hold.panned = true
}
function onWheel(event) {
  takeOver()
  handleViewportWheel(event)
}
function onMouseDown(event) {
  takeOver()
  handleViewportMouseDown(event)
}
function onTouchStart(event) {
  takeOver()
  touchActive.value = true
  trackTouchTarget(event.target)
  handleViewportTouchStart(event)
}
function onTouchEnd(event) {
  handleViewportTouchEnd(event)
  if (!event.touches || event.touches.length === 0) touchActive.value = false
}

// The touch gesture (and touchActive, which defers every fit) must not stay
// stuck when the end of a touch never reaches the viewport. Touch events go to
// the element where the touch started; if that pill left the DOM mid-touch,
// the event is dispatched to the detached element only and bubbles nowhere,
// so we also listen on the touch target itself, and on window as a fallback.
function onStrayTouchEnd(event) {
  if (!touchActive.value) return
  const target = event.target
  if (target?.isConnected && viewportRef.value?.contains(target)) return // the viewport handles it
  onTouchEnd(event)
}
const touchTargets = new Set()
function trackTouchTarget(target) {
  if (!target?.addEventListener || target === viewportRef.value || touchTargets.has(target)) return
  touchTargets.add(target)
  target.addEventListener('touchend', onStrayTouchEnd)
  target.addEventListener('touchcancel', onStrayTouchEnd)
}
function releaseTouchTargets() {
  touchTargets.forEach((target) => {
    target.removeEventListener('touchend', onStrayTouchEnd)
    target.removeEventListener('touchcancel', onStrayTouchEnd)
  })
  touchTargets.clear()
}
watch(touchActive, (active) => {
  if (!active) releaseTouchTargets()
})

onMounted(() => {
  const vp = viewportRef.value
  vp.addEventListener('wheel', onWheel, { passive: false })
  vp.addEventListener('mousedown', onMouseDown)
  vp.addEventListener('touchstart', onTouchStart, { passive: false })
  vp.addEventListener('touchmove', handleViewportTouchMove, { passive: false })
  vp.addEventListener('touchend', onTouchEnd, { passive: false })
  vp.addEventListener('touchcancel', onTouchEnd, { passive: false })
  window.addEventListener('mousemove', handleWindowMouseMove)
  window.addEventListener('mouseup', handleWindowMouseUp)
  window.addEventListener('blur', handleWindowMouseUp)
  window.addEventListener('touchend', onStrayTouchEnd)
  window.addEventListener('touchcancel', onStrayTouchEnd)
  fit()
})

onBeforeUnmount(() => {
  const vp = viewportRef.value
  if (vp) {
    vp.removeEventListener('wheel', onWheel)
    vp.removeEventListener('mousedown', onMouseDown)
    vp.removeEventListener('touchstart', onTouchStart)
    vp.removeEventListener('touchmove', handleViewportTouchMove)
    vp.removeEventListener('touchend', onTouchEnd)
    vp.removeEventListener('touchcancel', onTouchEnd)
  }
  window.removeEventListener('mousemove', handleWindowMouseMove)
  window.removeEventListener('mouseup', handleWindowMouseUp)
  window.removeEventListener('blur', handleWindowMouseUp)
  window.removeEventListener('touchend', onStrayTouchEnd)
  window.removeEventListener('touchcancel', onStrayTouchEnd)
  releaseTouchTargets()
  stopViewportDrag()
  stopTouchGesture()
  stopAnimation()
  motion.stop()
  pendingFit = false
})

defineExpose({
  /** Show the whole line to the selection. */
  fit: () => {
    release()
    fit()
  },
  /** The free area changed: keep the clicked branch in view, else fit. */
  refit: () => {
    const held = hold && nodeById.value.get(hold.id)
    if (!held) {
      fit()
      return
    }
    const { dx, dy } = revealHeld(held)
    if (dx || dy) animateTo(zoomScale.value, panX.value + dx, panY.value + dy)
  },
  /** New data is coming, not a new selection: the view stays on the node through it. */
  hold: (id) => {
    hold = { id: hold?.id ?? id, panned: true }
  },
  /** Forget the clicked node: the next layout change fits the view. */
  release,
})
</script>

<style scoped>
.tree-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--tree-bg);
  touch-action: none;
  user-select: none;
  cursor: grab;
}

.tree-canvas--dragging {
  cursor: grabbing;
}

.tree-canvas__scene {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.tree-canvas__scene--animate {
  transition: transform 250ms cubic-bezier(0.2, 0, 0, 1);
}

@media (prefers-reduced-motion: reduce) {
  .tree-canvas__scene--animate {
    transition: none;
  }
}

.tree-canvas__edges {
  position: absolute;
  top: 0;
  left: 0;
  overflow: visible;
  pointer-events: none;
}

.tree-canvas__edges path {
  fill: none;
  stroke: var(--tree-link);
  stroke-width: 2px;
  stroke-linecap: round;
}

.tree-canvas__bands {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

/* Above the scene: pills panned up slide under the label strip. */
.tree-canvas__labels {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  pointer-events: none;
}

/* Same duration and easing as the scene, so strips move with the pills. */
.tree-canvas__strips--animate .tree-canvas__band,
.tree-canvas__strips--animate .tree-canvas__generation {
  transition: left 250ms cubic-bezier(0.2, 0, 0, 1), width 250ms cubic-bezier(0.2, 0, 0, 1);
}

/* MOTION_MS and the easing of useTreeMotion. */
.tree-canvas__strips--motion .tree-canvas__band,
.tree-canvas__strips--motion .tree-canvas__generation {
  transition: left 400ms cubic-bezier(0.33, 1, 0.68, 1), width 400ms cubic-bezier(0.33, 1, 0.68, 1);
}

@media (prefers-reduced-motion: reduce) {
  .tree-canvas__strips--animate .tree-canvas__band,
  .tree-canvas__strips--animate .tree-canvas__generation,
  .tree-canvas__strips--motion .tree-canvas__band,
  .tree-canvas__strips--motion .tree-canvas__generation {
    transition: none;
  }
}

.tree-canvas__band {
  position: absolute;
  top: 0;
  bottom: 0;
}

.tree-canvas__band--fill {
  background: var(--tree-band);
}

.tree-canvas__generation {
  position: absolute;
  top: 0;
  box-sizing: border-box;
  padding-top: 14px; /* label at top 14, as on the board; height = LAYOUT.labelStripH */
  overflow: hidden;
  /* --strip-bg inline (PLAIN_STRIP_BG / BAND_STRIP_BG): opaque, so pills under
     the strip do not show through; one rule, so no cascade order can drop the tint */
  background: var(--strip-bg, var(--tree-bg));
  font-family: var(--font);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  color: var(--tree-label);
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
