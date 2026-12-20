import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../api', () => ({ default: { get: vi.fn() } }))

import api from '../api'
import appI18n from '../i18n/index.js'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'
import HomeView from '../views/HomeView.vue'

const STATS = { people: 5131, generations: 23, branches: [{ id: 85, name: 'Ұлы жүз', descendants: 0 }, { id: 86, name: 'Орта жүз', descendants: 4002 }] }
let wrapper
async function home() {
  wrapper = mount(HomeView, { global: { plugins: [appI18n], stubs: { RouterLink: RouterLinkStub } } })
  await flushPromises()
  return wrapper
}
const links = () => wrapper.findAllComponents(RouterLinkStub).map((l) => l.props('to'))
const plain = (s) => s.replace(/[\u00a0\u202f]/g, ' ')

beforeEach(() => {
  setActivePinia(createPinia())
  appI18n.global.locale.value = 'ru'
  api.get.mockReset().mockResolvedValue({ data: STATS })
})
afterEach(() => wrapper?.unmount())

describe('HomeView', () => {
  it('shows live numbers and the zhuz as links into the tree', async () => {
    const w = await home()
    expect(plain(w.find('.hero__stats').text())).toBe('5 131 человек · 23 колена')
    expect(w.findAll('.branch').map((b) => plain(b.findAll('span').map((x) => x.text()).join(': ')))).toEqual([
      'Ұлы жүз: пока не заполнен', 'Орта жүз: 4 002 потомка',
    ])
    expect(links().slice(0, 2)).toEqual(['/tree/85', '/tree/86'])
  })

  it('the search line opens the search window', async () => {
    await (await home()).find('.hero__search').trigger('click')
    expect(useUiStore().searchOpen).toBe(true)
  })

  it('«Add relatives» asks a guest to register', async () => {
    await home()
    expect(links().at(-1)).toBe('/register')
    wrapper.unmount()
    useAuthStore().token = 'x'
    await home()
    expect(links().at(-1)).toBe('/person/new')
  })

  it('without the numbers the search and the links still work', async () => {
    api.get.mockRejectedValue(new Error('net'))
    const w = await home()
    expect(w.find('.branches').exists()).toBe(false)
    expect(w.find('.hero__stats').text()).toBe('')
    expect(w.find('.hero__search').exists()).toBe(true)
    expect(links()).toEqual(['/tree', '/relation', '/register'])
  })

  it('an empty tree shows no zhuz block and no zeros', async () => {
    api.get.mockResolvedValue({ data: { people: 0, generations: 0, branches: [] } })
    const w = await home()
    expect(w.find('.branches').exists()).toBe(false)
    expect(w.find('.hero__stats').text()).toBe('')
  })
})
