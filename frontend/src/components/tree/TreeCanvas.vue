<template>
  <div
    ref="viewportRef"
    class="tree-canvas"
    :class="{ 'tree-canvas--dragging': isDragging }"
    role="group"
    :aria-label="t('tree.familyGraph')"
    @scroll="resetNativeScroll"
  >
    <div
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
        <path v-for="e in edges" :key="`${e.from}-${e.to}`" :d="e.d" />
      </svg>

      <div
        v-for="c in generationLabels"
        :key="`gen-${c.depth}`"
        class="tree-canvas__generation"
        :style="{ left: `${c.x}px`, top: `${c.top}px` }"
        aria-hidden="true"
      >
        {{ t('tree.generation', { n: c.depth + 1 }) }}
      </div>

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
import { useViewportGestures } from '../../composables/useViewportGestures.js'
import { fitToBox, focusBox, nextFocusId } from '../../utils/treeLayout.js'

const EMPTY_LAYOUT = { nodes: [], edges: [], columns: [], bounds: { x: 0, y: 0, w: 0, h: 0 } }
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }
const FIT_ANIMATION_MS = 250
/** Distance from a column's topmost pill top to its generation label top. */
const GENERATION_LABEL_OFFSET = 20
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

const generationLabels = computed(() => {
  const topByDepth = new Map()
  nodes.value.forEach((n) => {
    const top = n.y - n.h / 2
    if (!topByDepth.has(n.depth) || top < topByDepth.get(n.depth)) topByDepth.set(n.depth, top)
  })
  return (props.layout?.columns ?? [])
    .filter((c) => topByDepth.has(c.depth))
    .map((c) => ({ depth: c.depth, x: c.x, top: topByDepth.get(c.depth) - GENERATION_LABEL_OFFSET }))
})

// ─── Programmatic transform (fit / keep focus visible), animated ─────────────
const animating = ref(false)
let animationTimer = null

function stopAnimation() {
  clearTimeout(animationTimer)
  animationTimer = null
  animating.value = false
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
  if (!viewportRef.value || !nodes.value.length) return
  const viewport = viewportSize()
  if (!viewport.width || !viewport.height) return
  const selected = pillById.value.get(props.selectedId)
  const anchor = selected ? { x: selected.x + selected.w / 2, y: selected.y } : undefined
  const { scale, panX: x, panY: y } = fitToBox(
    focusBox(props.layout, props.selectedId),
    viewport,
    props.insets ?? ZERO_INSETS,
    undefined,
    anchor,
  )
  animateTo(scale, x, y)
}

/** Pan just enough to bring a node inside the viewport minus insets. */
function ensureVisible(id) {
  const n = nodeById.value.get(id)
  const { width, height } = viewportSize()
  if (!n || !width || !height || gestureActive.value) return
  const ins = props.insets ?? ZERO_INSETS
  const s = zoomScale.value
  const left = n.x * s + panX.value
  const right = (n.x + n.w) * s + panX.value
  const top = (n.y - n.h / 2) * s + panY.value
  const bottom = (n.y + n.h / 2) * s + panY.value
  let dx = 0
  let dy = 0
  if (left < ins.left) dx = ins.left - left
  else if (right > width - ins.right) dx = width - ins.right - right
  if (top < ins.top) dy = ins.top - top
  else if (bottom > height - ins.bottom) dy = height - ins.bottom - bottom
  if (dx || dy) animateTo(s, panX.value + dx, panY.value + dy)
}

watch(
  () => props.layout,
  async () => {
    await nextTick()
    fit()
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
  if (n.kind === 'collapsed') emit('expand-collapsed', n.collapsedIds)
  else emit('select', id)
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
function onWheel(event) {
  stopAnimation()
  handleViewportWheel(event)
}
function onMouseDown(event) {
  stopAnimation()
  handleViewportMouseDown(event)
}
function onTouchStart(event) {
  stopAnimation()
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
  pendingFit = false
})

defineExpose({ fit })
</script>

<style scoped>
.tree-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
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
  stroke: var(--edge);
  stroke-width: 1.5px;
}

.tree-canvas__generation {
  position: absolute;
  font-family: var(--font);
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
  color: var(--text-3);
  white-space: nowrap;
  pointer-events: none;
}
</style>
