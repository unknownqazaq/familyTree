/**
 * PersonProfile (/person/:id): header, lineage column, children, siblings,
 * actions menu by rights, stale responses after an :id change, not found.
 * Real Pinia stores; only `api.get` is mocked (per URL).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }))
import api from '../api'
import i18n from '../i18n'
import { useAuthStore } from '../stores/auth'
import { safeRemoveItem } from '../utils/storage'
import PersonProfile from '../views/PersonProfile.vue'
import { buildChildrenByParentId } from '../utils/treeUtils'
import { withAncestors } from './helpers/ancestors'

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
  api.get.mockImplementation(withAncestors(async (url) => {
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
  }))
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
      { path: '/tree/:id/family', name: 'tree-family', component: Blank },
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
/** Requests for a chain of ancestors (GET /persons/:id/ancestors), whichever person it starts from. */
const chainCalls = () => api.get.mock.calls.filter(([u]) => /\/ancestors$/.test(u)).length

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
  api.put.mockReset()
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
    const before = chainCalls()

    fail = false
    await wrapper.find('.lineage button.lineage__retry').trigger('click')
    await flushPromises()
    expect(chainCalls()).toBe(before + 1)
    expect(lineNames()).toEqual(['Алаш', 'Орта жүз', 'Керей', 'Абақ', 'ЕСЕНТАЙ'])
    expect(wrapper.find('.profile__head').text()).toContain('5 колено')
  })
})

describe('PersonProfile #children anchor', () => {
  it('the children section has id="children"; the hash scrolls to it once the page is ready', async () => {
    const targets = []
    const scroll = vi.fn(function () {
      targets.push(this)
    })
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(scroll)
    await mountAt('/person/125#children')
    const el = wrapper.find('#children')
    expect(el.exists()).toBe(true)
    expect(el.classes()).toContain('profile__children')
    expect(scroll).toHaveBeenCalled()
    expect(targets[0]).toBe(el.element)
    spy.mockRestore()
  })

  it('does not scroll without the hash', async () => {
    const scroll = vi.fn()
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(scroll)
    await mountAt('/person/125')
    expect(scroll).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('PersonProfile layout (boards ProfileB, P3Profile, ProfilePhone)', () => {
  // Алаш → … → ЕСЕНТАЙ → Сеңге → Сақаба (also Шаңия); ЕСЕНТАЙ's wife Күнбөпе.
  beforeEach(() => {
    seed([
      P(952, 'Сеңге', 125, { has_children: true }),
      P(1012, 'Сақаба', 952, { alt_name: 'Шаңия' }),
      P(130, 'Күнбөпе', 125, { kind: 'wife', has_children: true }),
      P(131, 'Байғазы', 130),
    ])
  })

  it('puts the lineage column beside the name card, not under it', async () => {
    await mountAt('/person/1012')
    const grid = wrapper.find('.profile').element
    const cols = Array.from(grid.children)
    expect(cols).toHaveLength(2)
    expect(cols[0].tagName).toBe('ASIDE')
    expect(cols[0].classList.contains('lineage')).toBe(true)
    expect(cols[1].classList.contains('profile__main')).toBe(true)
    // Name card first in the right column, then children, siblings, info.
    const main = Array.from(cols[1].children).map((el) => el.className)
    expect(main[0]).toContain('profile__head')
    expect(main[1]).toContain('profile__children')
    expect(main.at(-1)).toContain('profile__info')
  })

  it('titles the lineage with the person name', async () => {
    await mountAt('/person/1012')
    expect(wrapper.find('.lineage__title').text()).toBe('Линия рода · Сақаба')
  })

  it('shows son-of line', async () => {
    await mountAt('/person/1012')
    // With an alt name the path goes on the «также» line; the son-of line is the father only.
    expect(wrapper.find('.profile__alt').text()).toBe('также: Шаңия · Орта жүз › Керей › Абақ')
    expect(wrapper.find('.profile__kin').text()).toBe('Отец — Сеңге')
    wrapper.unmount()
    // Without an alt name: «Отец — {отец} · путь», as on ProfileB.
    await mountAt('/person/125')
    expect(wrapper.find('.profile__alt').exists()).toBe(false)
    expect(wrapper.find('.profile__kin').text()).toBe('Отец — Абақ · Орта жүз › Керей › Абақ')
    expect(wrapper.find('.profile__clan').text()).toBe('Орта жүз › Керей › Абақ')
  })

  it('the son of a wife is the son of her husband', async () => {
    await mountAt('/person/131')
    expect(wrapper.find('.profile__kin').text()).toMatch(/^Отец — ЕСЕНТАЙ/)
  })

  it('shows wife-of for a wife', async () => {
    await mountAt('/person/130')
    expect(wrapper.find('.profile__kin').text()).toMatch(/^Муж — ЕСЕНТАЙ/)
    expect(wrapper.find('.profile__kin').text()).not.toContain('Сын')
  })

  it('a daughter: «daughter of» on the kin line and the phone meta (kk: «{name} қызы»)', async () => {
    seed([P(1013, 'Ақбала', 952, { gender: 'f' })])
    i18n.global.locale.value = 'kk'
    await mountAt('/person/1013')
    expect(wrapper.find('.profile__kin').text()).toMatch(/^Сеңге қызы/)
    wrapper.unmount()
    await mountAsPhone('/person/1013')
    expect(wrapper.find('.profile__meta').text()).toMatch(/^7-буын · Сеңге қызы/)
    wrapper.unmount()
    i18n.global.locale.value = 'en'
    await mountAt('/person/1013')
    expect(wrapper.find('.profile__kin').text()).toMatch(/^Daughter of Сеңге/)
    wrapper.unmount()
    await mountAsPhone('/person/1013')
    expect(wrapper.find('.profile__meta').text()).toMatch(/^Generation 7 · daughter of Сеңге/)
    wrapper.unmount()
    i18n.global.locale.value = 'ru'
    await mountAt('/person/1013')
    expect(wrapper.find('.profile__kin').text()).toMatch(/^Отец — Сеңге/)
  })

  it('the root has no son-of line', async () => {
    await mountAt('/person/84')
    expect(wrapper.find('.profile__kin').exists()).toBe(false)
  })

  it('has an anchor for children', async () => {
    await mountAt('/person/1012')
    expect(wrapper.find('.profile__main #children').exists()).toBe(true)
  })

  it('the order panel and the toast sit outside the grid', async () => {
    await mountAt('/person/1012')
    expect(wrapper.find('.profile-page .profile__toast-region').exists()).toBe(true)
    expect(wrapper.find('.profile .profile__toast-region').exists()).toBe(false)
  })

  /** Mount with the phone media query (≤ 640px) matching. */
  async function mountAsPhone(path) {
    const original = window.matchMedia
    window.matchMedia = (q) => ({
      matches: q === '(max-width: 640px)',
      media: q,
      addEventListener() {},
      removeEventListener() {},
    })
    try {
      return await mountAt(path)
    } finally {
      window.matchMedia = original
    }
  }

  it('phone: short action labels and an icon share button (ProfilePhone)', async () => {
    await mountAsPhone('/person/1012')
    expect(wrapper.find('.profile__actions a[href="/tree/1012"]').text()).toBe('В дереве')
    expect(wrapper.find('.profile__actions a[href="/relation?a=1012"]').text()).toBe('Как связаны?')
    const share = wrapper.find('.profile__actions button.profile__share')
    expect(share.attributes('aria-label')).toBe('Поделиться')
    expect(share.text()).toBe('')
  })

  it('phone: one meta line «N колено · сын X · N детей», no path; «также» without path', async () => {
    children.set(1012, [P(2001, 'Абдрахман', 1012), P(2002, 'Бабышан', 1012)])
    await mountAsPhone('/person/1012')
    expect(wrapper.find('.profile__meta').text()).toBe('7 колено · отец — Сеңге · 2 ребёнка')
    expect(wrapper.find('.profile__alt').text()).toBe('также: Шаңия')
    expect(wrapper.find('.profile__gen').exists()).toBe(false)
    expect(wrapper.find('.profile__kin').exists()).toBe(false)
    expect(wrapper.find('.profile__clan').exists()).toBe(false)
  })

  it('phone: a wife gets «Муж — X · N сын»; no count without children', async () => {
    children.set(130, [P(131, 'Байғазы', 130)])
    await mountAsPhone('/person/130')
    expect(wrapper.find('.profile__meta').text()).toBe('Муж — ЕСЕНТАЙ · 1 сын')
    wrapper.unmount()
    await mountAsPhone('/person/131')
    expect(wrapper.find('.profile__meta').text()).toBe('6 колено · отец — ЕСЕНТАЙ')
  })

  it('phone (kk): a name leading the line is left as is, not capitalised', async () => {
    i18n.global.locale.value = 'kk'
    await mountAsPhone('/person/130')
    expect(wrapper.find('.profile__meta').text()).toMatch(/^ЕСЕНТАЙ әйелі/)
    i18n.global.locale.value = 'ru'
  })

  it('desktop has no meta line', async () => {
    await mountAt('/person/1012')
    expect(wrapper.find('.profile__meta').exists()).toBe(false)
  })

  it('phone: siblings collapsed to «Братья · N  Показать ›», expanding on tap', async () => {
    children.set(952, [P(1013, 'Біләл', 952), { ...db.get(1012) }, P(1014, 'Қасен', 952)])
    await mountAsPhone('/person/1012')
    const sibs = section('siblings')
    expect(sibs.find('h2').text()).toBe('Братья · 2')
    const toggle = sibs.find('button.profile__sibs-toggle')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.text()).toContain('Показать')
    expect(chipNames('siblings')).toEqual([])
    expect(toggle.attributes('aria-controls')).toBeUndefined() // nothing rendered to control yet
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.text()).toContain('Скрыть')
    expect(chipNames('siblings')).toEqual(['Біләл', 'Қасен'])
    expect(toggle.attributes('aria-controls')).toBeTruthy()
    expect(sibs.find(`#${toggle.attributes('aria-controls')}`).exists()).toBe(true)
  })

  it('desktop: siblings are shown without a toggle', async () => {
    children.set(952, [P(1013, 'Біләл', 952), { ...db.get(1012) }])
    await mountAt('/person/1012')
    expect(section('siblings').find('.profile__sibs-toggle').exists()).toBe(false)
    expect(chipNames('siblings')).toEqual(['Біләл'])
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

  it('children and siblings in the client order (kk names), not the server\'s codepoint order', async () => {
    // postgres on musl sorts by codepoint: Ә after Я.
    const server = [P(301, 'Аян', 125), P(302, 'Ярослав', 125), P(303, 'Әлем', 125)]
    children.set(125, server)
    children.set(89, [P(401, 'Аян', 89), P(402, 'Ярослав', 89), P(403, 'Әлем', 89), { ...CHAIN[4] }])
    await mountAt('/person/125')
    expect(chipNames('children')).toEqual(['Аян', 'Әлем', 'Ярослав'])
    expect(chipNames('siblings')).toEqual(['Аян', 'Әлем', 'Ярослав'])
    // the same order the tree uses
    const byParent = buildChildrenByParentId([CHAIN[4], ...server])
    expect(byParent.get(125).map((id) => server.find((p) => p.id === id).name)).toEqual(['Аян', 'Әлем', 'Ярослав'])
  })

  it('a manual order (sort_order) wins over names', async () => {
    children.set(125, [P(301, 'Аян', 125, { sort_order: 2 }), P(302, 'Ярослав', 125, { sort_order: 1 }), P(303, 'Әлем', 125)])
    await mountAt('/person/125')
    expect(chipNames('children')).toEqual(['Ярослав', 'Аян', 'Әлем'])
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
      ['Изменить потомков', '/tree/125/family'],
      ['Добавить ребёнка', '/tree/125/family?add=1'],
    ])
  })

  it.each([
    ['a person', {}],
    ['a wife', { kind: 'wife', gender: 'f' }],
  ])('anyone signed in may open the family of %s', async (_, extra) => {
    const auth = useAuthStore()
    auth.token = 'token'
    auth.user = { id: 2, role: 'user' }
    db.set(125, { ...db.get(125), ...extra })
    await mountAt('/person/125')
    await moreBtn().trigger('click')
    expect(wrapper.findAll('[role="menu"] a').map((a) => a.text())).toEqual(['Изменить потомков', 'Добавить ребёнка'])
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
    const before = chainCalls()
    wrapper.unmount()
    wrapper = null

    auth.logout()
    db.delete(89) // Абақ is private: hidden from the anonymous visitor
    await mountAt('/person/125')
    expect(chainCalls()).toBe(before + 1)
    expect(lineNames()).toEqual(['ЕСЕНТАЙ'])
    expect(wrapper.find('.lineage').text()).toContain('Выше — скрытые записи')
    expect(wrapper.text()).not.toContain('Абақ')
  })

  it('after login a hidden (404) ancestor is requested again', async () => {
    db.delete(89)
    await mountAt('/person/125')
    expect(lineNames()).toEqual(['ЕСЕНТАЙ'])
    const before = chainCalls()
    wrapper.unmount()
    wrapper = null

    seed([CHAIN[3]])
    await useAuthStore().login('u@x.kz', 'pw')
    await mountAt('/person/125')
    expect(chainCalls()).toBe(before + 1)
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

describe('PersonProfile with branch mothers (wives)', () => {
  // Алаш → Орта жүз → Керей → Абақ → Бөрте → 18.Жанжігіт; his wives
  // Күнбөпе, Жүзбике, Бейбіт, Ешіге (records under him) and their sons;
  // Сайболат is his direct son. Күнбөпе → Байғазы → … → Сақаба(Шаңия).
  // Birth order is set by hand (sort_order): by name alone the order would be
  // Бейбіт, Ешіге, Жүзбике, Күнбөпе, Сайболат.
  const W = (id, name, sort_order) => P(id, name, 100, { kind: 'wife', has_children: true, sort_order })
  const WIVES = [W(103, 'Күнбөпе', 2), W(104, 'Жүзбике', 3), W(105, 'Бейбіт', 4), W(106, 'Ешіге', 5)]
  // Sons in birth order (sort_order = position).
  const ordered = (list) => list.map((p, i) => ({ ...p, sort_order: i + 1 }))
  const SONS = {
    103: ordered([P(111, 'Байғазы', 103, { has_children: true }), P(112, 'Барғана', 103), P(113, 'Елқазы', 103)]),
    104: ordered([P(121, 'Жанторы', 104), P(122, 'Байторы', 104), P(123, 'Елторы', 104)]),
    105: ordered([P(131, 'Қойкелді', 105), P(132, 'Қойсоймас', 105), P(133, 'Қоймын', 105)]),
    106: ordered([P(141, 'Жанбыл', 106), P(142, 'Жанболат', 106)]),
  }
  const DIRECT = P(150, 'Сайболат', 100, { sort_order: 1 })
  const LINE = [
    P(90, 'Бөрте', 89),
    P(100, '18.Жанжігіт', 90, { has_children: true }),
    P(201, 'ЕСЕНТАЙ', 111),
    P(202, 'Дүтбай', 201),
    P(203, 'Кәрібай', 202),
    P(204, 'Сеңге', 203),
    P(205, 'Сақаба', 204, { alt_name: 'Шаңия' }),
  ]

  beforeEach(() => {
    seed([...LINE, ...WIVES, DIRECT, ...Object.values(SONS).flat()])
    // Server order: direct son and wives as the children endpoint sorts them.
    children.set(100, [DIRECT, ...WIVES])
    for (const [wid, sons] of Object.entries(SONS)) children.set(Number(wid), sons)
  })

  it('generation skips the wife; the line shows «через мать» without a number', async () => {
    await mountAt('/person/205')
    expect(wrapper.find('.profile__head').text()).toContain('12 колено')
    const mother = wrapper.find('.lineage__row--mother')
    expect(mother.text()).toContain('через мать: Күнбөпе')
    expect(mother.find('.lineage__gen').text()).toBe('')
    expect(mother.find('a[href="/person/103"]').exists()).toBe(true)
    // Numbers stay honest after the mother row: Байғазы is 7.
    const baigazy = wrapper.findAll('.lineage__row').find((r) => r.text().includes('Байғазы'))
    expect(baigazy.find('.lineage__gen').text()).toBe('7')
    expect(wrapper.find('.profile__clan').text()).toBe('Орта жүз › Керей › Абақ')
  })

  it('«жүз › род» skips wives', async () => {
    seed([
      P(1, 'Түбі', null),
      P(2, 'Әке', 1, { has_children: true }),
      P(3, 'Ана', 2, { kind: 'wife', has_children: true }),
      P(4, 'Ұл', 3),
      P(5, 'Немере', 4),
    ])
    await mountAt('/person/5')
    expect(wrapper.find('.profile__clan').text()).toBe('Әке › Ұл')
    expect(wrapper.find('.profile__head').text()).toContain('4 колено')
  })

  it('alt name: «также: Шаңия» under the name; no line without it', async () => {
    await mountAt('/person/205')
    expect(wrapper.find('h1').text()).toBe('Сақаба')
    expect(wrapper.find('.profile__alt').text()).toBe('также: Шаңия · Орта жүз › Керей › Абақ')
    wrapper.unmount()
    await mountAt('/person/204')
    expect(wrapper.find('.profile__alt').exists()).toBe(false)
  })

  it('wife profile: «мать ветки» badge, no generation, «Сыновья · 3», no siblings', async () => {
    await mountAt('/person/103')
    const head = wrapper.find('.profile__head')
    expect(head.find('.profile__mother').text()).toBe('мать ветки')
    expect(head.text()).not.toContain('колено')
    expect(section('children').find('h2').text()).toBe('Сыновья · 3')
    expect(chipNames('children')).toEqual(['Байғазы', 'Барғана', 'Елқазы'])
    expect(section('siblings').exists()).toBe(false)
    // Her own row in the line: highlighted, no number, no «через мать».
    expect(wrapper.find('.lineage__row--current .lineage__gen').text()).toBe('')
    expect(wrapper.find('.lineage__row--mother').exists()).toBe(false)
  })

  it('husband profile: direct sons first, then a group per wife linking to her', async () => {
    await mountAt('/person/100')
    const kids = section('children')
    expect(kids.find('h2').text()).toBe('Дети · 12')
    const groups = kids.findAll('.profile__group')
    expect(groups).toHaveLength(5)
    // First group: direct sons, no title.
    expect(groups[0].find('.profile__group-title').exists()).toBe(false)
    expect(groups[0].findAll('.chip__label').map((n) => n.text())).toEqual(['Сайболат'])
    const titled = groups.slice(1)
    expect(titled.map((g) => g.find('.profile__group-title a').attributes('href'))).toEqual([
      '/person/103',
      '/person/104',
      '/person/105',
      '/person/106',
    ])
    expect(titled[0].find('.profile__group-title').text()).toBe('Күнбөпе: дети')
    expect(titled[0].findAll('.chip__label').map((n) => n.text())).toEqual(['Байғазы', 'Барғана', 'Елқазы'])
    expect(titled[3].findAll('.chip__label').map((n) => n.text())).toEqual(['Жанбыл', 'Жанболат'])
    // Wives are not chips of their own.
    expect(chipNames('children')).not.toContain('Күнбөпе')
  })

  it('a wife without sons still gets her group with «сыновей пока нет»', async () => {
    db.set(106, { ...db.get(106), has_children: false })
    children.set(100, [DIRECT, ...WIVES.slice(0, 3), { ...WIVES[3], has_children: false }])
    children.delete(106)
    await mountAt('/person/100')
    expect(urlCalls('/persons/106/children')).toBe(0)
    const last = section('children').findAll('.profile__group').at(-1)
    expect(last.find('.profile__group-title').text()).toBe('Ешіге: дети')
    expect(last.text()).toContain('сыновей пока нет')
    expect(section('children').find('h2').text()).toBe('Дети · 10')
  })

  it("a wife's sons failing to load is a list error with retry", async () => {
    let fail = true
    overrides.set('/persons/104/children', async () => {
      if (fail) throw networkError()
      return { data: SONS[104] }
    })
    await mountAt('/person/100')
    expect(section('children').text()).toContain('Не удалось загрузить список')
    fail = false
    await section('children').find('button').trigger('click')
    await flushPromises()
    expect(section('children').find('h2').text()).toBe('Дети · 12')
  })

  it("late wives' sons for a previous :id are dropped", async () => {
    const slow = deferred()
    overrides.set('/persons/103/children', () => slow.promise)
    await mountAt('/person/100')
    await router.push('/person/150')
    await flushPromises()
    slow.resolve({ data: SONS[103] })
    await flushPromises()
    expect(wrapper.find('h1').text()).toBe('Сайболат')
    expect(section('children').text()).toContain('Детей в шежіре нет')
  })

  it('siblings: sons of the same mother; wives never appear', async () => {
    await mountAt('/person/111')
    expect(chipNames('siblings')).toEqual(['Барғана', 'Елқазы'])
    expect(section('siblings').find('h2').text()).toBe('Братья · 2')
    wrapper.unmount()
    // A direct son of the husband: his only «siblings» would be wives → none.
    await mountAt('/person/150')
    expect(section('siblings').exists()).toBe(false)
  })

  describe('«⋯ → Порядок детей»', () => {
    const signIn = (role = 'user') => {
      const auth = useAuthStore()
      auth.token = 'token'
      auth.user = { id: 1, role }
    }
    const menuButtons = () => wrapper.findAll('[role="menu"] button').map((b) => b.text())
    const openOrder = async () => {
      await moreBtn().trigger('click')
      await wrapper.findAll('[role="menu"] button').find((b) => b.text() === 'Порядок детей').trigger('click')
    }

    it('an editor gets it with ≥ 2 children; an anonymous visitor has no menu', async () => {
      await mountAt('/person/100')
      expect(moreBtn().exists()).toBe(false)
      wrapper.unmount()
      signIn()
      await mountAt('/person/100')
      await moreBtn().trigger('click')
      expect(menuButtons()).toEqual(['Порядок детей'])
    })

    it('not offered with fewer than 2 children, nor to a non-editor', async () => {
      signIn()
      await mountAt('/person/89') // Абақ: one child
      await moreBtn().trigger('click')
      expect(menuButtons()).toEqual([])
      wrapper.unmount()
      useAuthStore().user = { id: 2, role: 'user' }
      await mountAt('/person/100')
      await moreBtn().trigger('click')
      expect(menuButtons()).toEqual([])
    })

    it('the panel: the husband\'s own children as one list, then each wife\'s sons', async () => {
      signIn()
      await mountAt('/person/100')
      await openOrder()
      const lists = wrapper.findAll('.order__list')
      expect(lists).toHaveLength(5)
      expect(lists[0].findAll('.order__name').map((n) => n.text())).toEqual([
        'Сайболат',
        'Күнбөпе',
        'Жүзбике',
        'Бейбіт',
        'Ешіге',
      ])
      expect(wrapper.findAll('.order__group-title').map((h) => h.text())).toEqual([
        'Дети',
        'Күнбөпе: дети',
        'Жүзбике: дети',
        'Бейбіт: дети',
        'Ешіге: дети',
      ])
    })

    it('the panel starts in the profile\'s order, not the server\'s', async () => {
      signIn()
      // the server (codepoint order on musl) puts Әлем last; no sort_order set
      children.set(106, [P(141, 'Аян', 106), P(142, 'Ярослав', 106), P(143, 'Әлем', 106)])
      await mountAt('/person/100')
      const group = section('children').findAll('.profile__group').at(-1)
      expect(group.findAll('.chip__label').map((n) => n.text())).toEqual(['Аян', 'Әлем', 'Ярослав'])
      await openOrder()
      const last = wrapper.findAll('.order__list').at(-1)
      expect(last.findAll('.order__name').map((n) => n.text())).toEqual(['Аян', 'Әлем', 'Ярослав'])
    })

    it('saving sends the changed list, closes, reloads the children and returns focus', async () => {
      signIn('staff')
      api.put.mockImplementation(async () => ({ data: [] }))
      await mountAt('/person/100')
      const before = urlCalls('/persons/100/children')
      await openOrder()
      await wrapper.findAll('.order__list')[0].find('button[aria-label="Ниже"]').trigger('click')
      await wrapper.find('.order__save').trigger('click')
      await flushPromises()
      expect(api.put).toHaveBeenCalledWith('/persons/100/children/order', { ids: [103, 150, 104, 105, 106] })
      expect(wrapper.find('.order__list').exists()).toBe(false)
      expect(urlCalls('/persons/100/children')).toBe(before + 1)
      expect(document.activeElement).toBe(moreBtn().element)
    })

    it('a wife profile orders her sons', async () => {
      signIn()
      await mountAt('/person/103')
      await openOrder()
      const lists = wrapper.findAll('.order__list')
      expect(lists).toHaveLength(1)
      expect(lists[0].findAll('.order__name').map((n) => n.text())).toEqual(['Байғазы', 'Барғана', 'Елқазы'])
    })
  })
})
