/**
 * Shell dialogs (AppDrawer, SearchOverlay): Esc and the focus trap work
 * wherever focus is; Enter in search only picks results of the current text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { useUiStore } from '../stores/ui'
import { useTreeStore } from '../stores/tree'
import AppDrawer from '../components/shell/AppDrawer.vue'
import SearchOverlay from '../components/shell/SearchOverlay.vue'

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

describe('SearchOverlay keyboard', () => {
  let treeStore
  beforeEach(() => {
    treeStore = useTreeStore()
    // results carry the query so the test can tell which query they belong to
    treeStore.searchPersons = vi.fn(async (q) => {
      treeStore.searchResults = [{ id: q.length, name: q }]
    })
  })

  async function open() {
    await mountShell(SearchOverlay)
    ui.openSearch()
    await flushPromises()
    return wrapper.find('input')
  }

  it('shows the alternative name in results', async () => {
    treeStore.searchPersons = vi.fn(async () => {
      treeStore.searchResults = [{ id: 1, name: 'Сақаба', alt_name: 'Шаңия' }]
    })
    const input = await open()
    await input.setValue('Са')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await input.setValue('Сақ')
    vi.advanceTimersByTime(300)
    vi.useRealTimers()
    await flushPromises()
    expect(wrapper.find('.result').text()).toBe('Сақаба (Шаңия)')
  })

  it('Esc closes even when focus has left the dialog', async () => {
    await open()
    outside.focus()
    key(outside, { key: 'Escape' })
    await nextTick()
    expect(ui.searchOpen).toBe(false)
  })

  it('Shift+Tab with focus outside goes to the last control', async () => {
    const input = await open()
    outside.focus()
    key(outside, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(input.element)
  })

  it('Enter during the debounce searches the current text and picks from its results', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const input = await open()
    await input.setValue('ab')
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(wrapper.findAll('.result').map((b) => b.text())).toEqual(['ab'])

    await input.setValue('abc')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(treeStore.searchPersons).toHaveBeenLastCalledWith('abc')
    expect(router.currentRoute.value.fullPath).toBe('/tree/3')
  })

  it('Enter while the current search is in flight waits for it', async () => {
    let resolveSearch
    treeStore.searchPersons = vi.fn(
      (q) =>
        new Promise((resolve) => {
          resolveSearch = () => {
            treeStore.searchResults = [{ id: q.length, name: q }]
            resolve()
          }
        }),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const input = await open()
    await input.setValue('abcd')
    vi.advanceTimersByTime(300)
    await input.trigger('keydown', { key: 'Enter' })
    expect(router.currentRoute.value.fullPath).toBe('/')
    resolveSearch()
    await flushPromises()
    expect(treeStore.searchPersons).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe('/tree/4')
  })

  it('Enter with a too-short query does nothing', async () => {
    const input = await open()
    await input.setValue('a')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(treeStore.searchPersons).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/')
  })
})
