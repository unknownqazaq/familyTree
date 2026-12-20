/**
 * useTreeMotion
 *
 * Moves the tree from one layout to the next (FLIP). Vue renders the final
 * state at once; this composable offsets the rendered elements back to where
 * they were and lets them travel to their place. New nodes come out of their
 * nearest ancestor already on screen; removed ones are cloned into a «ghost»
 * layer and go back into it. Edges follow the nodes frame by frame.
 *
 * Coordinates are scene space, {x: left, y: centre, a: opacity}.
 */
import { edgePath } from '../utils/treeLayout.js'

export const MOTION_MS = 400

const easeOut = (t) => 1 - (1 - t) ** 3
const NODE_SELECTOR = '[data-node-id], [data-mother-id]'
const idOf = (el) => el.dataset.nodeId ?? el.dataset.motherId
const prefersReducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)

const placeOf = (n) => ({ x: n.x, y: n.y, a: 1 })
const samePlace = (p, q) => p.x === q.x && p.y === q.y && p.a === q.a
const mix = (p, q, e) => ({ x: p.x + (q.x - p.x) * e, y: p.y + (q.y - p.y) * e, a: p.a + (q.a - p.a) * e })

const indexOf = (layout) => ({
  byId: new Map(layout.nodes.map((n) => [n.id, n])),
  folded: layout.nodes.find((n) => n.kind === 'collapsed'),
})

/**
 * The nearest node of `layout` standing for `id`: itself, the «Алаш › … › X»
 * pill it is folded into, or an ancestor (parents are looked up in `from`,
 * the layout that has `id`). Both are indexOf() results.
 */
function standIn(id, layout, from) {
  const seen = new Set()
  let current = id
  while (current != null && !seen.has(current)) {
    seen.add(current)
    const own = layout.byId.get(current)
    if (own) return own
    if (layout.folded?.collapsedIds.includes(current)) return layout.folded
    const node = from.byId.get(current)
    current = node?.kind === 'collapsed' ? node.collapsedIds[node.collapsedIds.length - 1] : node?.parentId
  }
  return null
}

/**
 * @param {{
 *   sceneRef: import('vue').Ref,       rendered nodes and edges
 *   ghostNodesRef: import('vue').Ref,  empty element for clones of removed nodes
 *   ghostEdgesRef: import('vue').Ref,  empty <g> for clones of removed edges
 * }} options
 */
export function useTreeMotion({ sceneRef, ghostNodesRef, ghostEdgesRef }) {
  /** id → { node, el, from, to, now } of the rendered nodes of the running motion. */
  let live = new Map()
  /** The same for removed nodes; their `el` is a clone. */
  let ghosts = new Map()
  /** { from, to, el, d } — `d` is the final path of a rendered edge, null for a ghost. */
  let links = []
  let frame = 0
  /** Set by capture(), used by play(): { home, places } of the layout on screen. */
  let captured = null

  function dropGhosts() {
    ghosts.forEach((g) => g.el.remove())
    links.filter((l) => l.d == null).forEach((l) => l.el.remove())
    ghosts = new Map()
  }

  /** Put every rendered element in its final place. */
  function settle() {
    cancelAnimationFrame(frame)
    frame = 0
    live.forEach(({ el }) => {
      el.style.transform = ''
      el.style.opacity = ''
    })
    links.forEach((l) => {
      if (l.d == null) return
      l.el.setAttribute('d', l.d)
      l.el.style.opacity = ''
    })
    live = new Map()
    links = links.filter((l) => l.d == null)
  }

  function stop() {
    settle()
    dropGhosts()
    links = []
    captured = null
  }

  function draw(progress) {
    const e = easeOut(progress)
    const move = (item) => {
      item.now = mix(item.from, item.to, e)
      const { x, y, a } = item.now
      item.el.style.transform = `translate(${x - item.node.x}px, ${y - item.node.y}px)`
      item.el.style.opacity = a < 1 ? String(a) : ''
    }
    live.forEach(move)
    ghosts.forEach(move)
    links.forEach((l) => {
      const p = ghosts.get(l.from) ?? live.get(l.from)
      const c = ghosts.get(l.to) ?? live.get(l.to)
      if (!p || !c) {
        l.el.style.opacity = '0'
        return
      }
      const x1 = p.now.x + p.node.w
      // a child still inside its parent has no edge to show yet
      l.el.setAttribute('d', edgePath(x1, p.now.y, Math.max(x1, c.now.x), c.now.y))
      l.el.style.opacity = c.now.a < 1 ? String(c.now.a) : ''
    })
  }

  /**
   * Before the DOM update: remember where everything is, clone what leaves and
   * put the elements in their final place (Vue patches them from there). May
   * run again for a newer `next` before play(); `prev` is what is on screen.
   */
  function capture(prev, next) {
    if (!prev?.nodes.length || !next?.nodes.length || !sceneRef.value || prefersReducedMotion()) {
      stop()
      return
    }
    const places = captured?.places ?? new Map(prev.nodes.map((n) => [n.id, live.get(n.id)?.now ?? placeOf(n)]))
    const home = captured?.home ?? indexOf(prev)
    captured = { home, places }
    settle()
    const nextIds = new Set(next.nodes.map((n) => n.id))
    const leaving = prev.nodes.filter((n) => !nextIds.has(n.id))
    if (!leaving.length) return
    const leavingIds = new Set(leaving.map((n) => n.id))

    const nodeEls = new Map()
    sceneRef.value.querySelectorAll(NODE_SELECTOR).forEach((el) => nodeEls.set(idOf(el), el))
    leaving.forEach((node) => {
      const el = nodeEls.get(String(node.id))?.cloneNode(true)
      if (!el) return
      delete el.dataset.nodeId
      delete el.dataset.motherId
      ghostNodesRef.value.appendChild(el)
      ghosts.get(node.id)?.el.remove()
      ghosts.set(node.id, { node, el, home, now: places.get(node.id) })
    })
    const leavingEdges = new Map(
      prev.edges.filter((x) => leavingIds.has(x.to)).map((x) => [`${x.from}-${x.to}`, x]),
    )
    sceneRef.value.querySelectorAll('[data-edge]').forEach((el) => {
      const edge = leavingEdges.get(el.dataset.edge)
      if (!edge) return
      const clone = el.cloneNode(true)
      delete clone.dataset.edge
      ghostEdgesRef.value.appendChild(clone)
      links.push({ from: edge.from, to: edge.to, el: clone, d: null })
    })
  }

  /**
   * After the DOM update: start moving.
   * @param {object} next the layout now rendered
   * @param {(p: {x:number,y:number}) => {x:number,y:number}} toScene maps an old
   *   place to the scene point now drawn at the same spot of the screen, when
   *   the camera has jumped
   */
  function play(next, toScene = (p) => p) {
    if (!captured || !sceneRef.value) return
    const { home, places } = captured
    const nextIndex = indexOf(next)
    captured = null

    const shifted = (p) => ({ ...toScene(p), a: p.a })
    const placeNow = (id) => ghosts.get(id)?.now ?? places.get(id)

    const els = new Map()
    sceneRef.value.querySelectorAll(NODE_SELECTOR).forEach((el) => els.set(idOf(el), el))
    next.nodes.forEach((node) => {
      const el = els.get(String(node.id))
      if (!el) return
      const to = placeOf(node)
      let from = { ...to, a: 0 }
      if (placeNow(node.id)) {
        from = shifted(placeNow(node.id))
      } else {
        const origin = standIn(node.id, home, nextIndex)
        if (origin) from = { ...shifted(placeNow(origin.id)), a: 0 }
      }
      live.set(node.id, { node, el, from, to, now: from })
    })

    // A node that came back goes on from its ghost's place.
    ghosts.forEach((g, id) => {
      if (live.has(id)) {
        g.el.remove()
        ghosts.delete(id)
        return
      }
      const target = standIn(id, nextIndex, g.home)
      g.from = shifted(g.now)
      g.to = target ? { x: target.x, y: target.y, a: 0 } : { ...g.from, a: 0 }
      g.now = g.from
    })
    links = links.filter((l) => {
      if (ghosts.has(l.to)) return true
      l.el.remove()
      return false
    })

    if (!ghosts.size && [...live.values()].every((i) => samePlace(i.from, i.to))) {
      live = new Map()
      return
    }

    const edgeByKey = new Map(next.edges.map((x) => [`${x.from}-${x.to}`, x]))
    sceneRef.value.querySelectorAll('[data-edge]').forEach((el) => {
      const edge = edgeByKey.get(el.dataset.edge)
      if (edge) links.push({ from: edge.from, to: edge.to, el, d: edge.d })
    })

    let start = null
    const step = (time) => {
      start ??= time
      const progress = Math.min((time - start) / MOTION_MS, 1)
      if (progress === 1) {
        stop()
        return
      }
      draw(progress)
      frame = requestAnimationFrame(step)
    }
    draw(0)
    frame = requestAnimationFrame(step)
  }

  return { capture, play, stop }
}
