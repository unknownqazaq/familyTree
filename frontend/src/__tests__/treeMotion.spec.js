/**
 * The motion between two layouts, through TreeCanvas: frames are driven by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import TreeCanvas from '../components/tree/TreeCanvas.vue'
import { MOTION_MS } from '../composables/useTreeMotion.js'
import { buildChildrenByParentId, buildPersonById, buildRootIds } from '../utils/treeUtils.js'
import { computeVisibleNodes } from '../utils/treeAccordion.js'
import { layoutAccordion } from '../utils/treeLayout.js'
import { persons, loadedParentIds } from './fixtures/shejireTree.js'

const personById = buildPersonById(persons)
const args = {
  personById,
  childrenByParentId: buildChildrenByParentId(persons),
  rootIds: buildRootIds(persons, personById),
  loadedParentIds,
}
const layoutFor = (openIds, over = {}) =>
  layoutAccordion(computeVisibleNodes({ ...args, selectedId: 6, openIds: new Set(openIds), ...over }).nodes)
const CLOSED = layoutFor([1, 2, 4])
const OPEN = layoutFor([1, 2, 4, 6])

let wrapper
let callbacks
let now
let reduced

beforeEach(() => {
  callbacks = new Map()
  now = 0
  reduced = false
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (fn) => (callbacks.set(++id, fn), id))
  vi.stubGlobal('cancelAnimationFrame', (i) => callbacks.delete(i))
  vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ matches: reduced && q.includes('reduced-motion') }))
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Run the pending frame `ms` later. */
function tick(ms) {
  now += ms
  const due = [...callbacks.values()]
  callbacks.clear()
  due.forEach((fn) => fn(now))
}
const mountAt = (layout) => {
  wrapper = mount(TreeCanvas, {
    props: { layout, selectedId: 6 },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
    attachTo: document.body,
  })
}
const show = async (layout) => {
  await wrapper.setProps({ layout })
  await flushPromises()
}
const el = (id) => wrapper.element.querySelector(`[data-node-id="${id}"]`)
const ghosts = () => [...wrapper.element.querySelectorAll('.tree-canvas__ghosts > *')]
const nodeOf = (layout, id) => layout.nodes.find((n) => n.id === id)
/** Where an element is drawn now, scene space (left, centre). */
function drawnAt(e) {
  const [dx, dy] = (e.style.transform.match(/-?[\d.]+(e-\d+)?(?=px)/g) ?? ['0', '0']).map(Number)
  return { x: parseFloat(e.style.left) + dx, y: parseFloat(e.style.top) + parseFloat(e.style.height) / 2 + dy }
}
const expectAt = (e, p) => {
  expect(drawnAt(e).x).toBeCloseTo(p.x, 3)
  expect(drawnAt(e).y).toBeCloseTo(p.y, 3)
}

describe('tree motion', () => {
  it('takes less than half a second', () => expect(MOTION_MS).toBeLessThan(500))

  it('children come out of their parent and end in their place', async () => {
    mountAt(CLOSED)
    await show(OPEN)
    expectAt(el(100), nodeOf(CLOSED, 6))
    expect(el(100).style.opacity).toBe('0')
    tick(16)
    tick(MOTION_MS / 2)
    expect(Number(el(100).style.opacity)).toBeGreaterThan(0)
    tick(MOTION_MS)
    expect(el(100).style.transform).toBe('')
    expect(el(100).style.opacity).toBe('')
    expect(callbacks.size).toBe(0)
  })

  it('an edge follows its nodes and ends on the final path', async () => {
    mountAt(CLOSED)
    await show(OPEN)
    const path = () => wrapper.element.querySelector('[data-edge="6-117"]').getAttribute('d')
    const final = OPEN.edges.find((e) => e.to === 117).d
    tick(16)
    tick(100)
    expect(path()).not.toBe(final)
    tick(MOTION_MS)
    expect(path()).toBe(final)
  })

  it('closing: the children go back as inert ghosts and are removed', async () => {
    mountAt(OPEN)
    await show(CLOSED)
    expect(el(100)).toBeNull()
    expect(ghosts()).toHaveLength(18)
    expect(wrapper.element.querySelector('.tree-canvas__ghosts').hasAttribute('inert')).toBe(true)
    expect(ghosts()[0].hasAttribute('data-node-id')).toBe(false)
    expectAt(ghosts()[0], nodeOf(OPEN, 100))
    tick(16)
    tick(MOTION_MS)
    expect(ghosts()).toHaveLength(0)
    expect(wrapper.element.querySelectorAll('svg path')).toHaveLength(CLOSED.edges.length)
  })

  it('reopening halfway goes on from where the children are', async () => {
    mountAt(OPEN)
    await show(CLOSED)
    tick(16)
    tick(120)
    const at = drawnAt(ghosts()[0])
    const opacity = Number(ghosts()[0].style.opacity)
    await show(OPEN)
    expect(ghosts()).toHaveLength(0)
    expectAt(el(100), at)
    expect(Number(el(100).style.opacity)).toBeCloseTo(opacity, 6)
    tick(16)
    tick(MOTION_MS)
    expect(el(100).style.transform).toBe('')
  })

  it('folded ancestors go into the «…» pill and come out of it', async () => {
    const folded = layoutFor([1, 2, 4, 6], { collapseBeforeDepth: 2 })
    mountAt(OPEN)
    await show(folded)
    expectAt(el('collapsed'), nodeOf(OPEN, 2))
    tick(16)
    tick(MOTION_MS)
    expect(ghosts()).toHaveLength(0)
    await show(OPEN)
    expectAt(el(1), nodeOf(folded, 'collapsed'))
    expectAt(el(3), nodeOf(folded, 'collapsed'))
  })

  it('with reduced motion everything is in place at once', async () => {
    reduced = true
    mountAt(CLOSED)
    await show(OPEN)
    expect(el(100).style.transform).toBe('')
    await show(CLOSED)
    expect(ghosts()).toHaveLength(0)
    expect(callbacks.size).toBe(0)
  })

  it('the same places again (a count arrived) do not restart a running motion', async () => {
    mountAt(CLOSED)
    await show(OPEN)
    tick(16)
    tick(MOTION_MS - 50)
    await show(layoutFor([1, 2, 4, 6]))
    expect(callbacks.size).toBe(1)
    tick(60)
    expect(el(100).style.transform).toBe('')
    expect(callbacks.size).toBe(0)
  })

  it('two changes within one frame leave the edges on their final paths', async () => {
    mountAt(OPEN)
    const other = layoutFor([1, 2, 4])
    await show(other)
    await show(OPEN)
    tick(16)
    tick(MOTION_MS)
    for (const e of OPEN.edges) {
      expect(wrapper.element.querySelector(`[data-edge="${e.from}-${e.to}"]`).getAttribute('d')).toBe(e.d)
    }
  })

  describe('together with the camera, after a click', () => {
    const camera = () => {
      const [, x, y, s] = wrapper.element
        .querySelector('.tree-canvas__scene')
        .style.transform.match(/translate\((\S+)px, (\S+)px\) scale\((\S+)\)/)
        .map(Number)
      return { x, y, s }
    }
    const screenOf = (e) => {
      const p = drawnAt(e)
      const c = camera()
      return { x: p.x * c.s + c.x, y: p.y * c.s + c.y }
    }
    const expectSame = (p, q) => {
      expect(p.x).toBeCloseTo(q.x, 3)
      expect(p.y).toBeCloseTo(q.y, 3)
    }
    // narrow: the children do not fit, so the camera has to move as well
    async function clickToOpen() {
      mountAt(CLOSED)
      wrapper.element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 700, height: 900 })
      wrapper.vm.fit()
      await flushPromises()
      const before = { six: screenOf(el(6)), five: screenOf(el(5)) }
      el(6).click()
      const pan = camera()
      await show(OPEN)
      expect(camera()).not.toEqual(pan)
      return before
    }

    it('the first frame is drawn exactly where everything was', async () => {
      const before = await clickToOpen()
      expectSame(screenOf(el(6)), before.six)
      expectSame(screenOf(el(5)), before.five)
      expectSame(screenOf(el(100)), before.six)
    })

    it('ghosts leave from where they were on screen', async () => {
      await clickToOpen()
      tick(16)
      tick(MOTION_MS)
      // the user looks elsewhere, so closing has to keep this very spot
      const was = screenOf(el(117))
      el(6).click()
      await show(CLOSED)
      expectSame(screenOf(ghosts()[17]), was)
    })

    it('column strips slide along and stop when the user takes over', async () => {
      await clickToOpen()
      const strips = wrapper.element.querySelector('.tree-canvas__bands')
      expect(strips.className).toContain('tree-canvas__strips--motion')
      wrapper.element.dispatchEvent(new WheelEvent('wheel', { deltaY: 10 }))
      await flushPromises()
      expect(strips.className).not.toContain('tree-canvas__strips--motion')
    })
  })

  it('unmounting stops the motion', async () => {
    mountAt(CLOSED)
    await show(OPEN)
    wrapper.unmount()
    wrapper = null
    expect(callbacks.size).toBe(0)
  })
})
