import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import TreeCanvas from '../components/tree/TreeCanvas.vue'
import { buildChildrenByParentId, buildPersonById, buildRootIds } from '../utils/treeUtils.js'
import { computeVisibleNodes } from '../utils/treeAccordion.js'
import { LAYOUT, coreBox, fitToBox, focusBox, layoutAccordion } from '../utils/treeLayout.js'
import { persons, loadedParentIds } from './fixtures/shejireTree.js'

const personById = buildPersonById(persons)
const childrenByParentId = buildChildrenByParentId(persons)
const rootIds = buildRootIds(persons, personById)

const layoutFor = (selectedId, collapseBeforeDepth = 0) =>
  layoutAccordion(
    computeVisibleNodes({ personById, childrenByParentId, rootIds, loadedParentIds, selectedId, collapseBeforeDepth }).nodes,
  )

const i18n = () => createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })
const INSETS = { top: 10, right: 20, bottom: 30, left: 40 }

let wrapper
const mountCanvas = (props) => {
  wrapper = mount(TreeCanvas, {
    props: { insets: INSETS, ...props },
    global: { plugins: [i18n()] },
    attachTo: document.body,
  })
  return wrapper
}

const pill = (w, id) => w.find(`[data-node-id="${id}"]`)
const sceneTransform = (w) => w.find('.tree-canvas__scene').attributes('style')

function stubViewportSize(w, width, height) {
  const el = w.find('.tree-canvas').element
  el.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height })
}

afterEach(() => {
  vi.restoreAllMocks()
  wrapper?.unmount()
  wrapper = null
})

describe('TreeCanvas rendering', () => {
  it('renders one pill per node, one path per edge and a generation label per column', () => {
    const layout = layoutFor(4)
    const w = mountCanvas({ layout, selectedId: 4 })
    expect(w.findAll('button.pill')).toHaveLength(layout.nodes.length)
    expect(w.findAll('svg path')).toHaveLength(layout.edges.length)
    expect(w.findAll('.tree-canvas__generation').map((l) => l.text())).toEqual(
      layout.columns.map((c) => `Generation ${c.depth + 1}`),
    )
  })

  it('positions pills absolutely at left = x, top = y - h/2', () => {
    const layout = layoutFor(4)
    const n = layout.nodes.find((x) => x.id === 6)
    const style = pill(mountCanvas({ layout, selectedId: 4 }), 6).attributes('style')
    expect(style).toContain(`left: ${n.x}px`)
    expect(style).toContain(`top: ${n.y - n.h / 2}px`)
  })
})

describe('TreeCanvas columns (Tree A)', () => {
  it('draws a band per column, every other one filled', () => {
    const layout = layoutFor(6)
    const w = mountCanvas({ layout, selectedId: 6 })
    const bands = w.findAll('.tree-canvas__band')
    expect(bands).toHaveLength(layout.columns.length)
    expect(bands.map((b) => b.classes().includes('tree-canvas__band--fill'))).toEqual(layout.columns.map((c) => c.band))
  })

  it('keeps bands and generation labels out of the scene, following the horizontal pan only', async () => {
    const layout = layoutFor(6)
    const w = mountCanvas({ layout, selectedId: 6 })
    stubViewportSize(w, 800, 600)
    w.vm.fit()
    await nextTick()
    const sel = layout.nodes.find((n) => n.id === 6)
    const exp = fitToBox(focusBox(layout, 6), { width: 800, height: 600 }, INSETS, undefined, {
      x: sel.x + sel.w / 2,
      y: sel.y,
      core: coreBox(layout, 6),
    })
    const c = layout.columns[1]
    const left = `left: ${(c.x - LAYOUT.colGap / 2) * exp.scale + exp.panX}px`
    const width = `width: ${(c.w + LAYOUT.colGap) * exp.scale}px`
    const label = w.findAll('.tree-canvas__generation')[1]
    const band = w.findAll('.tree-canvas__band')[1]
    for (const el of [label, band]) {
      expect(el.element.closest('.tree-canvas__scene')).toBeNull()
      expect(el.attributes('style')).toContain(left)
      expect(el.attributes('style')).toContain(width)
      expect(el.attributes('style')).not.toContain('top:')
    }
    expect(label.text()).toBe(`Generation ${c.depth + 1}`)
  })

  it('draws bands under the pills and the generation labels above them', () => {
    const w = mountCanvas({ layout: layoutFor(6), selectedId: 6 })
    const order = [...w.find('.tree-canvas').element.children].map((el) => el.className.split(' ')[0])
    expect(order.indexOf('tree-canvas__bands')).toBeLessThan(order.indexOf('tree-canvas__scene'))
    expect(order.indexOf('tree-canvas__labels')).toBeGreaterThan(order.indexOf('tree-canvas__scene'))
    expect(w.findAll('.tree-canvas__labels .tree-canvas__generation')).toHaveLength(layoutFor(6).columns.length)
    // the label strip carries its band's fill so pills panned under it are hidden
    const cells = w.findAll('.tree-canvas__generation')
    expect(cells.map((l) => l.classes().includes('tree-canvas__generation--fill'))).toEqual(
      layoutFor(6).columns.map((c) => c.band),
    )
    // the outcome, not just the class: each cell carries its own opaque background
    // inline (--strip-bg, read by the single .tree-canvas__generation rule), so no
    // cascade order between rules can drop the band tint
    layoutFor(6).columns.forEach((c, i) => {
      const bg = cells[i].element.style.getPropertyValue('--strip-bg')
      expect(bg).toContain('var(--tree-bg)')
      if (c.band) expect(bg).toContain('var(--tree-band)')
      else expect(bg).not.toContain('var(--tree-band)')
    })
  })

  it('draws the edges as smooth curves', () => {
    const w = mountCanvas({ layout: layoutFor(6), selectedId: 6 })
    const ds = w.findAll('svg path').map((p) => p.attributes('d'))
    expect(ds.length).toBeGreaterThan(0)
    ds.forEach((d) => expect(d).toMatch(/^M\S+ C\S+ \S+ \S+$/))
  })
})

describe('TreeCanvas clicks', () => {
  it('emits select for a normal node', async () => {
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    await pill(w, 6).trigger('click')
    expect(w.emitted('select')).toEqual([[6]])
    expect(w.emitted('expand-collapsed')).toBeUndefined()
  })

  it('gives the collapsed column no generation label', () => {
    const layout = layoutFor(6, 2)
    const w = mountCanvas({ layout, selectedId: 6 })
    const labels = w.findAll('.tree-canvas__generation').map((l) => l.text())
    expect(labels).toHaveLength(layout.columns.length)
    expect(labels[0]).toBe('')
    expect(labels.slice(1).every((t) => t !== '')).toBe(true)
  })

  it('emits expand-collapsed with collapsedIds for the collapsed node', async () => {
    const w = mountCanvas({ layout: layoutFor(6, 2), selectedId: 6 })
    await pill(w, 'collapsed').trigger('click')
    expect(w.emitted('expand-collapsed')).toEqual([[[1, 2]]])
    expect(w.emitted('select')).toBeUndefined()
  })

  it('ignores a click right after a drag, accepts it once the window passes', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    const vp = w.find('.tree-canvas')
    vp.element.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10, bubbles: true }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 60, clientY: 40 }))
    window.dispatchEvent(new MouseEvent('mouseup', {}))
    await nextTick()

    await pill(w, 6).trigger('click')
    expect(w.emitted('select')).toBeUndefined()

    now.mockReturnValue(1_000_000 + 1000)
    await pill(w, 6).trigger('click')
    expect(w.emitted('select')).toEqual([[6]])
  })
})

describe('TreeCanvas keyboard', () => {
  const tabStops = (w) => w.findAll('button.pill').filter((b) => b.attributes('tabindex') === '0')

  it('has exactly one tab stop, the selected node', () => {
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    expect(tabStops(w)).toHaveLength(1)
    expect(tabStops(w)[0].attributes('data-node-id')).toBe('4')
  })

  it('falls back to the first node as tab stop without a selection', () => {
    const layout = layoutFor(null)
    const w = mountCanvas({ layout, selectedId: null })
    expect(tabStops(w)).toHaveLength(1)
    expect(tabStops(w)[0].attributes('data-node-id')).toBe(String(layout.nodes[0].id))
  })

  it('ArrowRight moves focus to the first child, ArrowLeft back to the parent', async () => {
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    await pill(w, 4).trigger('keydown', { key: 'ArrowRight' })
    await nextTick()
    expect(tabStops(w).map((b) => b.attributes('data-node-id'))).toEqual(['6'])
    expect(document.activeElement).toBe(pill(w, 6).element)

    await pill(w, 6).trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    await pill(w, 4).trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(tabStops(w).map((b) => b.attributes('data-node-id'))).toEqual(['2'])
    expect(document.activeElement).toBe(pill(w, 2).element)
  })

  it('keeps focus when there is nowhere to go', async () => {
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    await pill(w, 1).trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(tabStops(w).map((b) => b.attributes('data-node-id'))).toEqual(['4'])
  })

  it('resets the tab stop to the new selection', async () => {
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    await w.setProps({ layout: layoutFor(6), selectedId: 6 })
    expect(tabStops(w).map((b) => b.attributes('data-node-id'))).toEqual(['6'])
  })
})

describe('TreeCanvas fit', () => {
  it('fits the focus box anchored at the selected node into the viewport', () => {
    const layout = layoutFor(6)
    const w = mountCanvas({ layout, selectedId: 6 })
    stubViewportSize(w, 800, 600)
    w.vm.fit()
    return nextTick().then(() => {
      const sel = layout.nodes.find((n) => n.id === 6)
      const exp = fitToBox(focusBox(layout, 6), { width: 800, height: 600 }, INSETS, undefined, {
        x: sel.x + sel.w / 2,
        y: sel.y,
        core: coreBox(layout, 6),
      })
      expect(sceneTransform(w)).toContain(`translate(${exp.panX}px, ${exp.panY}px) scale(${exp.scale})`)
      expect(w.find('.tree-canvas__scene').classes()).toContain('tree-canvas__scene--animate')
    })
  })

  it('is a no-op when the viewport has no size', async () => {
    const w = mountCanvas({ layout: layoutFor(6), selectedId: 6 })
    stubViewportSize(w, 0, 0)
    w.vm.fit()
    await nextTick()
    expect(sceneTransform(w)).toContain('translate(0px, 0px) scale(1)')
  })

  it('refits after the layout changes', async () => {
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    stubViewportSize(w, 800, 600)
    const layout = layoutFor(6)
    await w.setProps({ layout, selectedId: 6 })
    await flushPromises()
    const exp = fitToBox(focusBox(layout, 6), { width: 800, height: 600 }, INSETS)
    expect(sceneTransform(w)).toContain(`scale(${exp.scale})`)
  })

  it('stops the fit animation when the user starts dragging', async () => {
    const w = mountCanvas({ layout: layoutFor(6), selectedId: 6 })
    stubViewportSize(w, 800, 600)
    w.vm.fit()
    await nextTick()
    w.find('.tree-canvas').element.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 5, clientY: 5, bubbles: true }))
    await nextTick()
    expect(w.find('.tree-canvas__scene').classes()).not.toContain('tree-canvas__scene--animate')
    window.dispatchEvent(new MouseEvent('mouseup', {}))
  })

  it('anchors on the selection and its children when even the minimum scale cannot fit the box', async () => {
    const layout = layoutFor(6)
    const w = mountCanvas({ layout, selectedId: 6 })
    stubViewportSize(w, 320, 240)
    w.vm.fit()
    await nextTick()
    const sel = layout.nodes.find((n) => n.id === 6)
    const anchor = { x: sel.x + sel.w / 2, y: sel.y, core: coreBox(layout, 6) }
    const exp = fitToBox(focusBox(layout, 6), { width: 320, height: 240 }, INSETS, undefined, anchor)
    const unanchored = fitToBox(focusBox(layout, 6), { width: 320, height: 240 }, INSETS)
    expect(exp.scale).toBe(0.75)
    expect(exp).not.toEqual(unanchored)
    expect(sceneTransform(w)).toContain(`translate(${exp.panX}px, ${exp.panY}px) scale(0.75)`)
  })
})

describe('TreeCanvas fit during gestures', () => {
  const expectedFit = (layout, id) => {
    const sel = layout.nodes.find((n) => n.id === id)
    return fitToBox(focusBox(layout, id), { width: 800, height: 600 }, INSETS, undefined, {
      x: sel.x + sel.w / 2,
      y: sel.y,
      core: coreBox(layout, id),
    })
  }
  const touchEvent = (type, touches) => {
    const e = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'touches', { value: touches })
    return e
  }

  it('defers a layout-driven fit while the mouse is down, runs it after mouseup', async () => {
    const w = mountCanvas({ layout: layoutFor(4), selectedId: 4 })
    stubViewportSize(w, 800, 600)
    const scene = () => w.find('.tree-canvas__scene')
    w.find('.tree-canvas').element.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 5, clientY: 5, bubbles: true }))
    const layout = layoutFor(6)
    await w.setProps({ layout, selectedId: 6 })
    await flushPromises()
    expect(scene().classes()).not.toContain('tree-canvas__scene--animate')
    expect(sceneTransform(w)).toContain('translate(0px, 0px) scale(1)')

    window.dispatchEvent(new MouseEvent('mouseup', {}))
    await flushPromises()
    const exp = expectedFit(layout, 6)
    expect(sceneTransform(w)).toContain(`translate(${exp.panX}px, ${exp.panY}px) scale(${exp.scale})`)
    expect(scene().classes()).toContain('tree-canvas__scene--animate')
  })

  it('defers an explicit fit() during a pinch until all touches end', async () => {
    const layout = layoutFor(6)
    const w = mountCanvas({ layout, selectedId: 6 })
    stubViewportSize(w, 800, 600)
    const vp = w.find('.tree-canvas').element
    const two = [{ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 200 }]
    vp.dispatchEvent(touchEvent('touchstart', two))
    w.vm.fit()
    await flushPromises()
    expect(sceneTransform(w)).toContain('translate(0px, 0px) scale(1)')

    vp.dispatchEvent(touchEvent('touchend', []))
    await flushPromises()
    const exp = expectedFit(layout, 6)
    expect(sceneTransform(w)).toContain(`translate(${exp.panX}px, ${exp.panY}px) scale(${exp.scale})`)
  })

  it('runs a deferred fit when the touch ends outside the viewport (window touchend)', async () => {
    const layout = layoutFor(6)
    const w = mountCanvas({ layout, selectedId: 6 })
    stubViewportSize(w, 800, 600)
    w.find('.tree-canvas').element.dispatchEvent(touchEvent('touchstart', [{ clientX: 10, clientY: 10 }]))
    w.vm.fit()
    await flushPromises()
    expect(sceneTransform(w)).toContain('translate(0px, 0px) scale(1)')

    window.dispatchEvent(touchEvent('touchend', []))
    await flushPromises()
    const exp = expectedFit(layout, 6)
    expect(sceneTransform(w)).toContain(`translate(${exp.panX}px, ${exp.panY}px) scale(${exp.scale})`)
  })

  it('runs a deferred fit when the touched pill left the DOM before the touch ended', async () => {
    const w = mountCanvas({ layout: layoutFor(6), selectedId: 6 })
    stubViewportSize(w, 800, 600)
    const touched = pill(w, 100).element
    touched.dispatchEvent(touchEvent('touchstart', [{ clientX: 10, clientY: 10 }]))
    const layout = layoutFor(4)
    await w.setProps({ layout, selectedId: 4 })
    await flushPromises()
    expect(touched.isConnected).toBe(false)
    expect(sceneTransform(w)).toContain('translate(0px, 0px) scale(1)')

    // A touch whose target was removed no longer bubbles to the viewport or window.
    touched.dispatchEvent(touchEvent('touchend', []))
    await flushPromises()
    const exp = expectedFit(layout, 4)
    expect(sceneTransform(w)).toContain(`translate(${exp.panX}px, ${exp.panY}px) scale(${exp.scale})`)
  })

  it('removes its window touch listeners on unmount', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const w = mountCanvas({ layout: layoutFor(6), selectedId: 6 })
    const added = add.mock.calls.filter(([type]) => type === 'touchend' || type === 'touchcancel')
    expect(added).toHaveLength(2)
    w.unmount()
    wrapper = null
    added.forEach(([type, fn]) => expect(remove).toHaveBeenCalledWith(type, fn))
  })
})

describe('TreeCanvas focus after expanding the collapsed pill', () => {
  it('moves DOM focus to the new tab stop when the focused pill disappears', async () => {
    const w = mountCanvas({ layout: layoutFor(6, 2), selectedId: 6 })
    pill(w, 'collapsed').element.focus()
    await nextTick()
    expect(pill(w, 'collapsed').attributes('tabindex')).toBe('0')
    await pill(w, 'collapsed').trigger('click')
    expect(w.emitted('expand-collapsed')).toEqual([[[1, 2]]])

    await w.setProps({ layout: layoutFor(6), selectedId: 6 })
    await flushPromises()
    expect(pill(w, 'collapsed').exists()).toBe(false)
    expect(pill(w, 6).attributes('tabindex')).toBe('0')
    expect(document.activeElement).toBe(pill(w, 6).element)
  })
})

describe('TreeCanvas camera after a click', () => {
  const openLayout = (selectedId, openIds) =>
    layoutAccordion(
      computeVisibleNodes({
        personById, childrenByParentId, rootIds, loadedParentIds, selectedId, openIds: new Set(openIds),
      }).nodes,
    )
  const camera = (w) => {
    const [, x, y, s] = sceneTransform(w).match(/translate\((\S+)px, (\S+)px\) scale\((\S+)\)/).map(Number)
    return { x, y, s }
  }
  const onScreen = (w, layout, id) => {
    const n = layout.nodes.find((x) => x.id === id)
    const c = camera(w)
    return { x: n.x * c.s + c.x, y: n.y * c.s + c.y }
  }
  async function mounted(layout, selectedId, width = 1600, height = 1200) {
    const w = mountCanvas({ layout, selectedId })
    stubViewportSize(w, width, height)
    w.vm.fit()
    await nextTick()
    return w
  }
  const expectSameSpot = (a, b) => {
    expect(a.x).toBeCloseTo(b.x, 6)
    expect(a.y).toBeCloseTo(b.y, 6)
  }

  it('the clicked node stays where it is and the scale does not change', async () => {
    const before = openLayout(4, [1, 2, 4])
    const w = await mounted(before, 4, 2400)
    const spot = onScreen(w, before, 6)
    const { s } = camera(w)
    await pill(w, 6).trigger('click')
    // first the branch opens, then the selection arrives
    const opened = openLayout(4, [1, 2, 4, 6])
    await w.setProps({ layout: opened })
    await flushPromises()
    expectSameSpot(onScreen(w, opened, 6), spot)
    const selected = openLayout(6, [1, 2, 4, 6])
    await w.setProps({ layout: selected, selectedId: 6 })
    await flushPromises()
    expectSameSpot(onScreen(w, selected, 6), spot)
    expect(camera(w).s).toBe(s)
  })

  it('pans just enough to show children that do not fit, keeping the node on screen', async () => {
    const before = openLayout(4, [1, 2, 4])
    const w = await mounted(before, 4, 700, 900)
    await pill(w, 6).trigger('click')
    const after = openLayout(6, [1, 2, 4, 6])
    const x = onScreen(w, before, 6).x
    await w.setProps({ layout: after, selectedId: 6 })
    await flushPromises()
    const c = camera(w)
    const child = after.nodes.find((n) => n.id === 100)
    expect((child.x + child.w) * c.s + c.x).toBeCloseTo(700 - INSETS.right, 6)
    expect(onScreen(w, after, 6).x).toBeLessThan(x)
    expect(onScreen(w, after, 6).x).toBeGreaterThanOrEqual(INSETS.left - 1e-6)
  })

  it('after release() (a selection from search, a breadcrumb) the view is fitted', async () => {
    const w = await mounted(openLayout(4, [1, 2, 4]), 4)
    await pill(w, 6).trigger('click')
    await w.setProps({ layout: openLayout(6, [1, 2, 4, 6]), selectedId: 6 })
    await flushPromises()
    w.vm.release()
    const back = openLayout(4, [1, 2, 4, 6])
    await w.setProps({ layout: back, selectedId: 4 })
    await flushPromises()
    const sel = back.nodes.find((n) => n.id === 4)
    const exp = fitToBox(focusBox(back, 4), { width: 1600, height: 1200 }, INSETS, undefined, { x: sel.x + sel.w / 2, y: sel.y, core: coreBox(back, 4) })
    expect(camera(w)).toEqual({ x: exp.panX, y: exp.panY, s: exp.scale })
  })

  it('refit keeps the scale and the node after a click; release makes the next change fit', async () => {
    const w = await mounted(openLayout(4, [1, 2, 4]), 4)
    await pill(w, 6).trigger('click')
    const after = openLayout(6, [1, 2, 4, 6])
    await w.setProps({ layout: after, selectedId: 6 })
    await flushPromises()
    const before = camera(w)
    w.vm.refit()
    await nextTick()
    expect(camera(w)).toEqual(before)

    w.vm.release()
    const closed = openLayout(6, [1, 2, 4])
    await w.setProps({ layout: closed })
    await flushPromises()
    expect(camera(w)).not.toEqual(before)
  })

  it('after release() even an identical layout is fitted', async () => {
    const w = await mounted(openLayout(4, [1, 2, 4]), 4)
    const fitted = camera(w)
    await pill(w, 6).trigger('click')
    await w.setProps({ layout: openLayout(4, [1, 2, 4, 6]) })
    await flushPromises()
    expect(camera(w)).not.toEqual(fitted)
    w.vm.release()
    await w.setProps({ layout: openLayout(4, [1, 2, 4, 6]) })
    await flushPromises()
    const l = w.props('layout')
    const sel = l.nodes.find((n) => n.id === 4)
    const exp = fitToBox(focusBox(l, 4), { width: 1600, height: 1200 }, INSETS, undefined, { x: sel.x + sel.w / 2, y: sel.y, core: coreBox(l, 4) })
    expect(camera(w)).toEqual({ x: exp.panX, y: exp.panY, s: exp.scale })
  })

  it('an explicit fit() ends the hold', async () => {
    const w = await mounted(openLayout(4, [1, 2, 4]), 4, 700, 900)
    await pill(w, 6).trigger('click')
    const l = openLayout(6, [1, 2, 4, 6])
    await w.setProps({ layout: l, selectedId: 6 })
    await flushPromises()
    w.vm.fit()
    await nextTick()
    const fitted = camera(w)
    w.vm.refit() // nothing is held: the same fit again, not a reveal
    await nextTick()
    expect(camera(w)).toEqual(fitted)
    const closed = openLayout(6, [1, 2, 4])
    await w.setProps({ layout: closed })
    await flushPromises()
    const sel = closed.nodes.find((n) => n.id === 6)
    const exp = fitToBox(focusBox(closed, 6), { width: 700, height: 900 }, INSETS, undefined, { x: sel.x + sel.w / 2, y: sel.y, core: coreBox(closed, 6) })
    expect(camera(w)).toEqual({ x: exp.panX, y: exp.panY, s: exp.scale })
  })

  it('once the user has moved the view, neither new data nor refit moves it back', async () => {
    const w = await mounted(openLayout(4, [1, 2, 4]), 4)
    await pill(w, 6).trigger('click')
    await w.setProps({ layout: openLayout(6, [1, 2, 4, 6]), selectedId: 6 })
    await flushPromises()
    const vp = w.find('.tree-canvas').element
    vp.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 0, clientY: 0, bubbles: true }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: -1500, clientY: 0 }))
    window.dispatchEvent(new MouseEvent('mouseup', {}))
    await nextTick()
    const moved = camera(w)
    await w.setProps({ layout: openLayout(6, [1, 2, 4, 6]) }) // a count arrived: the same places
    await flushPromises()
    w.vm.refit()
    await nextTick()
    expect(camera(w)).toEqual(moved)
  })

  it('new data in the same places does not refit a view the user has moved', async () => {
    const w = await mounted(openLayout(6, [1, 2, 4, 6]), 6)
    const vp = w.find('.tree-canvas').element
    vp.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 0, clientY: 0, bubbles: true }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 90, clientY: 40 }))
    window.dispatchEvent(new MouseEvent('mouseup', {}))
    await nextTick()
    const moved = camera(w)
    await w.setProps({ layout: openLayout(6, [1, 2, 4, 6]) })
    await flushPromises()
    expect(camera(w)).toEqual(moved)
  })

  it('children arriving while the user drags: the node follows the drag, nothing jumps', async () => {
    const before = openLayout(4, [1, 2, 4])
    const w = await mounted(before, 4)
    await pill(w, 6).trigger('click')
    const spot = onScreen(w, before, 6)
    const vp = w.find('.tree-canvas').element
    vp.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 0, clientY: 0, bubbles: true }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 0 }))
    const after = openLayout(6, [1, 2, 4, 6])
    await w.setProps({ layout: after, selectedId: 6 })
    await flushPromises()
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50, clientY: 10 }))
    window.dispatchEvent(new MouseEvent('mouseup', {}))
    await nextTick()
    expectSameSpot(onScreen(w, after, 6), { x: spot.x + 50, y: spot.y + 10 })
  })
})
