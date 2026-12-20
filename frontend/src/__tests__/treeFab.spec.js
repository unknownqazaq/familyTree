import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import TreeFab from '../components/tree/TreeFab.vue'

const i18n = () => createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })

let wrapper
function mountFab(props = {}) {
  wrapper = mount(TreeFab, { props, global: { plugins: [i18n()] }, attachTo: document.body })
  return wrapper
}
const toggle = (w) => w.find('.tree-fab__toggle')
const labels = (w) => w.findAll('.tree-fab__label').map((l) => l.text())

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('TreeFab', () => {
  it('closed shows a menu icon (three bars), open shows ×, never a plus', async () => {
    const w = mountFab()
    expect(toggle(w).text()).not.toContain('+')
    const bars = toggle(w).findAll('line')
    expect(bars).toHaveLength(3)
    // geometry: three horizontal bars (same y at both ends), one under another
    bars.forEach((l) => expect(l.attributes('y1')).toBe(l.attributes('y2')))
    bars.forEach((l) => expect(l.attributes('x1')).not.toBe(l.attributes('x2')))
    expect(new Set(bars.map((l) => l.attributes('y1'))).size).toBe(3)
    await toggle(w).trigger('click')
    expect(toggle(w).findAll('line')).toHaveLength(2)
    expect(toggle(w).attributes('aria-label')).toBe('Actions')
    expect(toggle(w).classes()).not.toContain('tree-fab__toggle--open')
  })

  it('starts closed with aria-expanded=false', () => {
    const w = mountFab()
    expect(toggle(w).attributes('aria-label')).toBe('Actions')
    expect(toggle(w).attributes('aria-expanded')).toBe('false')
    expect(w.find('.tree-fab__actions').exists()).toBe(false)
  })

  it('without a selection offers only «Search»', async () => {
    const w = mountFab({ hasSelection: false })
    await toggle(w).trigger('click')
    expect(toggle(w).attributes('aria-expanded')).toBe('true')
    expect(labels(w)).toEqual(['Search'])
  })

  it('with a selection offers search, share and center, each emitting its event and closing', async () => {
    const w = mountFab({ hasSelection: true })
    await toggle(w).trigger('click')
    expect(labels(w)).toEqual(['Search', 'Share lineage', 'To selected'])
    for (const [i, event] of ['search', 'share', 'center'].entries()) {
      if (!w.find('.tree-fab__actions').exists()) await toggle(w).trigger('click')
      await w.findAll('.tree-fab__action')[i].trigger('click')
      expect(w.emitted(event)).toHaveLength(1)
      expect(w.find('.tree-fab__actions').exists()).toBe(false)
      expect(document.activeElement).toBe(toggle(w).element)
    }
  })

  it('Esc closes and returns focus to the toggle', async () => {
    const w = mountFab({ hasSelection: true })
    await toggle(w).trigger('click')
    await nextTick()
    const first = w.find('.tree-fab__action')
    expect(document.activeElement).toBe(first.element)
    await first.trigger('keydown', { key: 'Escape' })
    expect(w.find('.tree-fab__actions').exists()).toBe(false)
    expect(toggle(w).attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle(w).element)
  })

  it('a click outside closes it', async () => {
    const w = mountFab({ hasSelection: true })
    await toggle(w).trigger('click')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await nextTick()
    expect(w.find('.tree-fab__actions').exists()).toBe(false)
  })
})

describe('TreeFab «Collapse all»', () => {
  it('is offered only while a side branch is open, with or without a selection', async () => {
    const w = mountFab({ canCollapse: true })
    await toggle(w).trigger('click')
    expect(labels(w)).toEqual(['Search', 'Collapse all'])
    await w.findAll('.tree-fab__action')[1].trigger('click')
    expect(w.emitted('collapse')).toHaveLength(1)
    await w.setProps({ hasSelection: true })
    await toggle(w).trigger('click')
    expect(labels(w)).toEqual(['Search', 'Share lineage', 'To selected', 'Collapse all'])
    await toggle(w).trigger('click')
    await w.setProps({ canCollapse: false })
    await toggle(w).trigger('click')
    expect(labels(w)).not.toContain('Collapse all')
  })
})
