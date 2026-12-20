import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import AppHeader from '../components/shell/AppHeader.vue'
import { useUiStore } from '../stores/ui'

const setLocale = vi.fn()
vi.mock('../i18n', async (orig) => ({ ...(await orig()), setLocale: (l) => setLocale(l) }))

let wrapper
function mountHeader(locale = 'ru') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: 'en', messages })
  const stub = { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } }
  wrapper = mount(AppHeader, { global: { plugins: [pinia, i18n], stubs: stub } })
  return { w: wrapper, ui: useUiStore() }
}
afterEach(() => { wrapper?.unmount(); setLocale.mockClear() })

describe('AppHeader', () => {
  it('renders language as text buttons with the active one marked', () => {
    const { w } = mountHeader('ru')
    const btns = w.findAll('.lang-btn')
    expect(btns.map((b) => b.text())).toEqual(['ҚАЗ', 'РУС', 'ENG'])
    expect(btns.map((b) => b.attributes('aria-current'))).toEqual([undefined, 'true', undefined])
    expect(w.find('select').exists()).toBe(false)
  })
  it('switches locale on click through setLocale', async () => {
    const { w } = mountHeader('ru')
    await w.findAll('.lang-btn')[2].trigger('click')
    expect(setLocale).toHaveBeenCalledWith('en')
  })
  it('compact phone button cycles to the next locale', async () => {
    const { w } = mountHeader('ru')
    const b = w.find('.lang-cycle')
    expect(b.text()).toBe('РУС')
    await b.trigger('click')
    expect(setLocale).toHaveBeenCalledWith('en')
  })
  it('folds long breadcrumb paths in the header', () => {
    const { w, ui } = mountHeader()
    ui.setBreadcrumb(Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `P${i + 1}` })))
    return w.vm.$nextTick().then(() => {
      const inline = w.find('.crumbs-inline')
      expect(inline.text().replace(/[\s›]+/g, ' ').trim()).toBe('P1 P2 P3 … P9 P10')
      expect(inline.find('[aria-current="page"]').text()).toBe('P10')
    })
  })
  it('folds the phone crumb strip to first, «…N…», last two', async () => {
    const { w, ui } = mountHeader()
    ui.setBreadcrumb(Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `P${i + 1}` })))
    await w.vm.$nextTick()
    const strip = w.find('.crumbs-strip .crumbs')
    expect(strip.text().replace(/[\s›]+/g, ' ').trim()).toBe('P1 …9… P11 P12')
    expect(strip.find('.crumb-collapsed').text()).toBe('…9…')
    expect(strip.find('[aria-current="page"]').text()).toBe('P12')
  })
  it('shows generation in the phone crumb strip', async () => {
    const { w, ui } = mountHeader()
    ui.setBreadcrumb([{ id: 1, name: 'A' }, { id: 2, name: 'B' }])
    ui.generation = 12
    await w.vm.$nextTick()
    expect(w.find('.crumbs-strip').text().endsWith('12 колено')).toBe(true)
  })
  it('omits the generation when unknown', async () => {
    const { w, ui } = mountHeader()
    ui.setBreadcrumb([{ id: 1, name: 'A' }])
    await w.vm.$nextTick()
    expect(w.find('.crumbs-strip').text()).not.toMatch(/колено/)
  })
})
