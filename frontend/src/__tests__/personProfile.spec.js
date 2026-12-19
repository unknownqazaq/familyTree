/**
 * PersonProfile (/person/:id): header, lineage column, children, siblings,
 * actions menu by rights, stale responses after an :id change, not found.
 * Real Pinia stores; only `api.get` is mocked (per URL).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
import api from '../api'
import i18n from '../i18n'
import { useAuthStore } from '../stores/auth'
import { safeRemoveItem } from '../utils/storage'
import PersonProfile from '../views/PersonProfile.vue'

const Blank = { template: '<div />' }
const P = (id, name, parent_id, extra = {}) => ({
  id,
  name,
  parent_id,
  access: 'public',
  status: 'published',
  created_by: 1,
  has_children: false,
  ...extra,
})

// Алаш → Орта жүз → Керей → Абақ → ЕСЕНТАЙ
const CHAIN = [P(84, 'Алаш', null), P(86, 'Орта жүз', 84), P(88, 'Керей', 86), P(89, 'Абақ', 88), P(125, 'ЕСЕНТАЙ', 89)]

let db // id → person
let children // parent id → person[]
let overrides // url → async () => response (throws for errors)
let wrapper
let router

const notFound = () => Object.assign(new Error('404'), { response: { status: 404 } })
const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })

function mockApi() {
  api.get.mockImplementation(async (url) => {
    if (overrides.has(url)) return overrides.get(url)()
    let m = url.match(/^\/persons\/(\d+)\/children$/)
    if (m) return { data: (children.get(Number(m[1])) ?? []).map((p) => ({ ...p })) }
    m = url.match(/^\/persons\/(\d+)$/)
    if (m) {
      const p = db.get(Number(m[1]))
      if (!p) throw notFound()
      return { data: { ...p } }
    }
    throw notFound()
  })
}

function seed(list) {
  for (const p of list) db.set(p.id, p)
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function mountAt(path) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tree', name: 'tree', component: Blank },
      { path: '/tree/:id', name: 'tree-person', component: Blank },
      { path: '/relation', name: 'relation', component: Blank },
      { path: '/person/new', name: 'new-person', component: Blank },
      { path: '/person/:id', name: 'person-profile', component: Blank },
      { path: '/person/:id/edit', name: 'edit-person', component: Blank },
    ],
  })
  router.push(path)
  await router.isReady()
  wrapper = mount(PersonProfile, { global: { plugins: [router, i18n] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

const lineNames = () => wrapper.findAll('.lineage__name').map((n) => n.text())
const section = (cls) => wrapper.find(`.profile__${cls}`)
const chipNames = (cls) => section(cls).findAll('.chip__label').map((n) => n.text())
const moreBtn = () => wrapper.find('button[aria-haspopup="menu"]')
const urlCalls = (url) => api.get.mock.calls.filter(([u]) => u === url).length

beforeEach(() => {
  safeRemoveItem('access_token')
  safeRemoveItem('refresh_token')
  setActivePinia(createPinia())
  i18n.global.locale.value = 'ru'
  db = new Map()
  children = new Map()
  overrides = new Map()
  api.get.mockReset()
  api.post.mockReset()
  api.post.mockResolvedValue({ data: { access_token: 'a', refresh_token: 'r' } })
  overrides.set('/auth/me', async () => ({ data: { id: 1, role: 'user' } }))
  mockApi()
  seed(CHAIN)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('PersonProfile header and line', () => {
  it('renders name, generation and line', async () => {
    await mountAt('/person/125')
    expect(wrapper.find('h1').text()).toBe('ЕСЕНТАЙ')
    expect(wrapper.find('.profile__head').text()).toContain('5 колено')
    expect(lineNames()).toEqual(['Алаш', 'Орта жүз', 'Керей', 'Абақ', 'ЕСЕНТАЙ'])
    expect(wrapper.find('.profile__clan').text()).toBe('Орта жүз › Керей › Абақ')
    // Each ancestor links to its profile; the person is marked current.
    const current = wrapper.find('.lineage [aria-current="page"]')
    expect(current.text()).toContain('ЕСЕНТАЙ')
    expect(wrapper.find('.lineage a[href="/person/86"]').exists()).toBe(true)
  })

  it('header actions link to the tree and the relation page', async () => {
    await mountAt('/person/125')
    expect(wrapper.find('.profile__actions a[href="/tree/125"]').text()).toBe('Открыть в дереве')
    expect(wrapper.find('.profile__actions a[href="/relation?a=125"]').text()).toBe('Как мы связаны с…')
    expect(wrapper.find('.profile__actions button.profile__share').text()).toBe('Поделиться')
  })

  it('collapses a long line', async () => {
    const long = [P(1, 'N1', null)]
    for (let i = 2; i <= 13; i++) long.push(P(i, `N${i}`, i - 1))
    seed(long)
    await mountAt('/person/13')
    expect(lineNames()).toEqual(['N1', 'N2', 'N3', 'N8', 'N9', 'N10', 'N11', 'N12', 'N13'])
    const gap = wrapper.find('.lineage__gap')
    expect(gap.text()).toContain('ещё 4')
    await gap.trigger('click')
    expect(lineNames()).toHaveLength(13)
    expect(wrapper.find('.lineage__gap').exists()).toBe(false)
  })

  it('hidden ancestor', async () => {
    db.delete(89) // parent of 125 → 404
    // The backend still answers 200 with the visible children of a hidden parent.
    children.set(89, [P(201, 'A', 89), { ...CHAIN[4] }])
    await mountAt('/person/125')
    expect(urlCalls('/persons/89/children')).toBe(1)
    expect(wrapper.text()).not.toContain('колено')
    expect(wrapper.find('.lineage').text()).toContain('Выше — скрытые записи')
    expect(lineNames()).toEqual(['ЕСЕНТАЙ'])
    expect(wrapper.find('.lineage__gen').exists()).toBe(false)
    expect(section('siblings').exists()).toBe(false)
  })

  it('line network error shows retry', async () => {
    let fail = true
    overrides.set('/persons/88', async () => {
      if (fail) throw networkError()
      return { data: { ...db.get(88) } }
    })
    await mountAt('/person/125')
    expect(wrapper.find('.lineage').text()).toContain('Не удалось загрузить линию')
    expect(wrapper.find('.profile__head').text()).not.toContain('колено')
    const before = urlCalls('/persons/88')

    fail = false
    await wrapper.find('.lineage button.lineage__retry').trigger('click')
    await flushPromises()
    expect(urlCalls('/persons/88')).toBe(before + 1)
    expect(lineNames()).toEqual(['Алаш', 'Орта жүз', 'Керей', 'Абақ', 'ЕСЕНТАЙ'])
    expect(wrapper.find('.profile__head').text()).toContain('5 колено')
  })
})

describe('PersonProfile sections', () => {
  it('siblings exclude the person', async () => {
    children.set(89, [P(201, 'A', 89, { has_children: true }), P(202, 'B', 89), { ...CHAIN[4] }])
    await mountAt('/person/125')
    expect(chipNames('siblings')).toEqual(['A', 'B'])
    expect(section('siblings').find('h2').text()).toBe('Братья · 2')
    // Pills: with children → branch look + «›», without → outline.
    const [a, b] = section('siblings').findAll('a.chip')
    expect(a.attributes('href')).toBe('/person/201')
    expect(a.classes()).toContain('chip--branch')
    expect(a.text()).toContain('›')
    expect(b.classes()).toContain('chip--leaf')
    expect(b.text()).not.toContain('›')
  })

  it('lists children with a count', async () => {
    children.set(125, [P(301, 'Бала', 125), P(302, 'Қыз', 125)])
    await mountAt('/person/125')
    expect(section('children').find('h2').text()).toBe('Дети · 2')
    expect(chipNames('children')).toEqual(['Бала', 'Қыз'])
  })

  it('no children message', async () => {
    await mountAt('/person/125')
    expect(section('children').text()).toContain('Детей в шежіре нет')
    expect(section('children').findAll('.chip')).toHaveLength(0)
  })

  it('section counts only once the list is loaded', async () => {
    const slowKids = deferred()
    const slowSibs = deferred()
    overrides.set('/persons/125/children', () => slowKids.promise)
    overrides.set('/persons/89/children', () => slowSibs.promise)
    await mountAt('/person/125')
    expect(section('children').find('h2').text()).toBe('Дети')
    expect(section('siblings').find('h2').text()).toBe('Братья')
    slowKids.reject(networkError())
    slowSibs.resolve({ data: [P(201, 'A', 89), { ...CHAIN[4] }] })
    await flushPromises()
    expect(section('children').find('h2').text()).toBe('Дети')
    expect(section('siblings').find('h2').text()).toBe('Братья · 1')
  })

  it('children fetch error shows retry', async () => {
    let fail = true
    overrides.set('/persons/125/children', async () => {
      if (fail) throw networkError()
      return { data: [P(301, 'Бала', 125)] }
    })
    await mountAt('/person/125')
    expect(section('children').text()).toContain('Не удалось загрузить список')
    fail = false
    await section('children').find('button').trigger('click')
    await flushPromises()
    expect(chipNames('children')).toEqual(['Бала'])
  })

  it('reference and history keep line breaks; empty → «Сведений пока нет»', async () => {
    db.set(125, { ...db.get(125), reference: 'a\nb', history: 'c' })
    await mountAt('/person/125')
    const info = section('info')
    expect(info.text()).toContain('a\nb')
    expect(info.text()).toContain('c')
    expect(info.text()).not.toContain('Сведений пока нет')
    wrapper.unmount()

    db.set(125, { ...db.get(125), reference: '', history: '' })
    await mountAt('/person/125')
    expect(section('info').text()).toContain('Сведений пока нет')
    expect(section('info').find('a').exists()).toBe(false) // anonymous: no «Изменить»
  })

  it('root person: no siblings section', async () => {
    await mountAt('/person/84')
    expect(section('siblings').exists()).toBe(false)
    expect(wrapper.find('.profile__head').text()).toContain('1 колено')
  })
})

describe('PersonProfile menu', () => {
  it('menu by rights', async () => {
    await mountAt('/person/125')
    expect(moreBtn().exists()).toBe(false)
    wrapper.unmount()

    const auth = useAuthStore()
    auth.token = 'token'
    auth.user = { id: 1, role: 'user' }
    await mountAt('/person/125')
    await moreBtn().trigger('click')
    const items = wrapper.findAll('[role="menu"] a')
    expect(items.map((a) => [a.text(), a.attributes('href')])).toEqual([
      ['Изменить', '/person/125/edit'],
      ['Добавить ребёнка', '/person/new?parent=125'],
    ])
  })

  it('signed-in non-creator gets only «Добавить ребёнка»', async () => {
    const auth = useAuthStore()
    auth.token = 'token'
    auth.user = { id: 2, role: 'user' }
    await mountAt('/person/125')
    await moreBtn().trigger('click')
    expect(wrapper.findAll('[role="menu"] a').map((a) => a.text())).toEqual(['Добавить ребёнка'])
  })
})

describe('PersonProfile navigation and states', () => {
  it('ignores stale responses after :id change', async () => {
    seed([P(1, 'Бірінші', null), P(2, 'Екінші', null)])
    const slow = deferred()
    overrides.set('/persons/1/children', () => slow.promise)
    children.set(2, [P(22, 'Екіншінің баласы', 2)])

    await mountAt('/person/1')
    await router.push('/person/2')
    await flushPromises()
    expect(wrapper.find('h1').text()).toBe('Екінші')
    expect(chipNames('children')).toEqual(['Екіншінің баласы'])

    slow.resolve({ data: [P(11, 'Біріншінің баласы', 1)] })
    await flushPromises()
    expect(chipNames('children')).toEqual(['Екіншінің баласы'])
    expect(wrapper.find('h1').text()).toBe('Екінші')
  })

  it('a failed record load (not 404) shows an error and «Повторить» reloads', async () => {
    let fail = true
    overrides.set('/persons/125', async () => {
      if (fail) throw networkError()
      return { data: { ...db.get(125) } }
    })
    await mountAt('/person/125')
    expect(wrapper.text()).toContain('Не удалось загрузить')
    expect(wrapper.text()).not.toContain('Человек не найден или скрыт')
    expect(wrapper.find('a[href="/tree"]').exists()).toBe(false)
    fail = false
    await wrapper.find('.profile__load-error button').trigger('click')
    await flushPromises()
    expect(wrapper.find('h1').text()).toBe('ЕСЕНТАЙ')
    expect(lineNames()).toHaveLength(5)
  })

  it('siblings wait for the line: none while it loads, none once the parent turns out hidden', async () => {
    db.delete(89)
    children.set(89, [P(201, 'A', 89), { ...CHAIN[4] }])
    const slowParent = deferred()
    overrides.set('/persons/89', () => slowParent.promise)
    await mountAt('/person/125')
    // Siblings are loaded, the line is not yet.
    expect(urlCalls('/persons/89/children')).toBe(1)
    expect(section('siblings').exists()).toBe(false)
    slowParent.reject(notFound())
    await flushPromises()
    expect(lineNames()).toEqual(['ЕСЕНТАЙ'])
    expect(section('siblings').exists()).toBe(false)
  })

  it('siblings appear once a visible parent has loaded', async () => {
    children.set(89, [P(201, 'A', 89), { ...CHAIN[4] }])
    const slowParent = deferred()
    overrides.set('/persons/89', () => slowParent.promise)
    await mountAt('/person/125')
    expect(section('siblings').exists()).toBe(false)
    slowParent.resolve({ data: { ...db.get(89) } })
    await flushPromises()
    expect(chipNames('siblings')).toEqual(['A'])
  })

  it('a siblings request failing with 404 is an error with retry, not a silent gap', async () => {
    let fail = true
    overrides.set('/persons/89/children', async () => {
      if (fail) throw notFound()
      return { data: [P(201, 'A', 89)] }
    })
    await mountAt('/person/125')
    expect(section('siblings').text()).toContain('Не удалось загрузить список')
    fail = false
    await section('siblings').find('button').trigger('click')
    await flushPromises()
    expect(chipNames('siblings')).toEqual(['A'])
  })

  it('ids that are not plain safe positive integers are «not found» without a request', async () => {
    seed([P(1000, 'Мың', null)])
    for (const raw of ['1e3', '99999999999999999999', '0x10']) {
      api.get.mockClear()
      await mountAt(`/person/${raw}`)
      expect(wrapper.text(), raw).toContain('Человек не найден или скрыт')
      expect(api.get, raw).not.toHaveBeenCalled()
      wrapper.unmount()
      wrapper = null
    }
  })

  it('not found', async () => {
    await mountAt('/person/999')
    expect(wrapper.text()).toContain('Человек не найден или скрыт')
    const link = wrapper.find('a[href="/tree"]')
    expect(link.text()).toBe('К дереву')
    expect(wrapper.find('h1').exists()).toBe(false)
  })
})

describe('PersonProfile across a user change', () => {
  it('after logout a private ancestor loaded for the user is requested again (not shown from the store)', async () => {
    const auth = useAuthStore()
    await auth.login('u@x.kz', 'pw')
    await mountAt('/person/125')
    expect(lineNames()).toEqual(['Алаш', 'Орта жүз', 'Керей', 'Абақ', 'ЕСЕНТАЙ'])
    const before = urlCalls('/persons/89')
    wrapper.unmount()
    wrapper = null

    auth.logout()
    db.delete(89) // Абақ is private: hidden from the anonymous visitor
    await mountAt('/person/125')
    expect(urlCalls('/persons/89')).toBe(before + 1)
    expect(lineNames()).toEqual(['ЕСЕНТАЙ'])
    expect(wrapper.find('.lineage').text()).toContain('Выше — скрытые записи')
    expect(wrapper.text()).not.toContain('Абақ')
  })

  it('after login a hidden (404) ancestor is requested again', async () => {
    db.delete(89)
    await mountAt('/person/125')
    expect(lineNames()).toEqual(['ЕСЕНТАЙ'])
    const before = urlCalls('/persons/89')
    wrapper.unmount()
    wrapper = null

    seed([CHAIN[3]])
    await useAuthStore().login('u@x.kz', 'pw')
    await mountAt('/person/125')
    expect(urlCalls('/persons/89')).toBe(before + 1)
    expect(lineNames()).toEqual(['Алаш', 'Орта жүз', 'Керей', 'Абақ', 'ЕСЕНТАЙ'])
  })

  it('a logout while the profile is open reloads it for the anonymous visitor', async () => {
    const auth = useAuthStore()
    await auth.login('u@x.kz', 'pw')
    await mountAt('/person/125')
    expect(lineNames()).toHaveLength(5)
    db.delete(89)
    auth.logout()
    await flushPromises()
    expect(wrapper.find('h1').text()).toBe('ЕСЕНТАЙ')
    expect(lineNames()).toEqual(['ЕСЕНТАЙ'])
    expect(wrapper.text()).not.toContain('Абақ')
  })
})
