/**
 * Shell dialogs (AppDrawer): Esc and the focus trap work wherever focus is.
 * SearchOverlay has its own spec (searchOverlay.spec.js).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { useUiStore } from '../stores/ui'
import AppDrawer from '../components/shell/AppDrawer.vue'

const Blank = { template: '<div />' }

let wrapper
let router
let outside
let ui

async function mountShell(component) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Blank },
      { path: '/:rest(.*)*', component: Blank },
    ],
  })
  router.push('/')
  await router.isReady()
  wrapper = mount(component, {
    global: {
      plugins: [router, createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
  await flushPromises()
}

const key = (target, init) => target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))

beforeEach(() => {
  setActivePinia(createPinia())
  ui = useUiStore()
  outside = document.createElement('button')
  document.body.appendChild(outside)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  outside.remove()
  vi.useRealTimers()
})

describe('AppDrawer keyboard', () => {
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled])'
  async function open() {
    await mountShell(AppDrawer)
    ui.drawerOpen = true
    await flushPromises()
    const panel = wrapper.find('[role="dialog"]').element
    const els = [...panel.querySelectorAll(FOCUSABLE)]
    return { panel, first: els[0], last: els[els.length - 1] }
  }

  it('Shift+Tab from the panel itself wraps to the last control', async () => {
    const { panel, last } = await open()
    expect(document.activeElement).toBe(panel)
    key(panel, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('Tab on the last control wraps to the first; Shift+Tab on the first to the last', async () => {
    const { first, last } = await open()
    last.focus()
    key(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    key(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('Tab with focus outside the dialog brings it back in', async () => {
    const { first } = await open()
    outside.focus()
    key(outside, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
  })

  it('Esc closes even when focus has left the dialog', async () => {
    await open()
    outside.focus()
    key(outside, { key: 'Escape' })
    await nextTick()
    expect(ui.drawerOpen).toBe(false)
  })

  it('no keyboard handling once closed', async () => {
    await open()
    ui.drawerOpen = false
    await flushPromises()
    outside.focus()
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    outside.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })
})
