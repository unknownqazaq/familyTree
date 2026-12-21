/**
 * RelationPage (/relation?a=&b=): query → names in the fields and the
 * relation table; one id; invalid and unknown ids; special cases; network
 * error + retry; swap, select, reset; /path redirect.
 * Real Pinia stores; only `api.get` is mocked (per URL).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({ default: { get: vi.fn() } }))
import api from '../api'
import i18n from '../i18n'
import { routes } from '../router'
import RelationPage from '../views/RelationPage.vue'
import PersonPicker from '../components/search/PersonPicker.vue'
import { useAuthStore } from '../stores/auth'
import { safeRemoveItem } from '../utils/storage'
import { withAncestors } from './helpers/ancestors'

const Blank = { template: '<div />' }
const P = (id, name, parent_id) => ({
  id,
  name,
  parent_id,
  kind: id === 109 ? 'wife' : 'person',
  access: 'public',
  status: 'published',
  created_by: 1,
  has_children: true,
})

const NAMES = {
  84: 'Алаш',
  86: 'Орта жүз',
  88: 'Керей',
  89: 'Абақ',
  103: '18.Жанжігіт',
  109: 'Күнбөпе',
  110: 'Байғазы',
  111: 'Барғана',
  112: 'Жанторы',
  1012: 'Сақаба(Шаңия)',
  610: 'Дауыл',
}
/** Records for a chain root → … → person. */
function chain(ids) {
  return ids.map((id, i) => P(id, NAMES[id] ?? `N${id}`, i === 0 ? null : ids[i - 1]))
}
const CHAIN_1012 = chain([84, 86, 88, 89, 92, 103, 109, 110, 125, 926, 930, 952, 1012])
const CHAIN_610 = chain([84, 86, 88, 89, 92, 103, 109, 110, 123, 294, 301, 606, 607, 610])

let db // id → person
let overrides // url → () => response (throws for errors)
let wrapper
let router

const notFound = () => Object.assign(new Error('404'), { response: { status: 404 } })
const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })

function mockApi() {
  api.get.mockImplementation(withAncestors(async (url) => {
    if (overrides.has(url)) return overrides.get(url)()
    const m = url.match(/^\/persons\/(\d+)$/)
    if (m) {
      const p = db.get(Number(m[1]))
      if (!p) throw notFound()
      return { data: { ...p } }
    }
    throw notFound()
  }))
}

/** Hold every request to `url` until the returned function is called. */
function holdUrl(url) {
  const waiting = []
  const id = Number(url.split('/').pop())
  overrides.set(url, () => new Promise((r) => waiting.push(() => r({ data: { ...db.get(id) } }))))
  return () => {
    overrides.delete(url)
    waiting.splice(0).forEach((go) => go())
  }
}

function seed(list) {
  for (const p of list) db.set(p.id, p)
}

async function mountAt(path) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/relation', name: 'relation', component: Blank },
      { path: '/tree/:id', name: 'tree-person', component: Blank },
      { path: '/person/:id', name: 'person-profile', component: Blank },
    ],
  })
  router.push(path)
  await router.isReady()
  wrapper = mount(RelationPage, { global: { plugins: [router, i18n] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

const inputs = () => wrapper.findAll('.relation__picker input')
const headline = () => wrapper.find('.relation__headline')
const bodyRows = () => wrapper.findAll('.relation-table tbody tr.relation-table__row')
const urls = () => api.get.mock.calls.map(([u]) => u)

beforeEach(() => {
  safeRemoveItem('access_token')
  setActivePinia(createPinia())
  i18n.global.locale.value = 'ru'
  db = new Map()
  overrides = new Map()
  api.get.mockReset()
  mockApi()
  seed(CHAIN_1012)
  seed(CHAIN_610)
  seed([{ ...P(113, 'Айғаным', 103), kind: 'wife' }, P(111, NAMES[111], 109), P(112, NAMES[112], 103), P(1013, 'Альт', 110)])
  db.get(1013).alt_name = 'Шаңия'
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('RelationPage from the query', () => {
  it('restores both people from the query', async () => {
    await mountAt('/relation?a=1012&b=610')
    expect(inputs()[0].element.value).toBe('Сақаба(Шаңия)')
    expect(inputs()[1].element.value).toBe('Дауыл')
    expect(headline().text()).toBe('Сақаба(Шаңия) и Дауыл — родственники через Байғазы')
    const summary = wrapper.find('.relation__summary').text()
    expect(summary).toContain('7 колено')
    expect(summary).not.toContain('8 колено')
    expect(summary).toContain('на 5 колен')
    expect(summary).toContain('на 6 колен')
    const table = wrapper.find('table.relation-table')
    expect(table.find('caption').classes()).toContain('sr-only')
    const lca = table.find('tbody tr.relation-table__row--ancestor')
    expect(lca.text()).toContain('Байғазы')
    expect(lca.find('td[colspan="2"]').exists()).toBe(true)
    expect(bodyRows()).toHaveLength(6)
    // Generation numbers: LCA 7 (the wife is no generation), rows 8…13.
    expect(lca.find('th').text()).toBe('7')
    expect(bodyRows().map((r) => r.find('th').text())).toEqual(['8', '9', '10', '11', '12', '13'])
    // the wife is above the common ancestor: no note anywhere
    expect(table.text()).not.toContain('мать:')
    // A ends at row 12, B at 13; A's column is empty below.
    expect(bodyRows()[5].findAll('td')[0].text()).toBe('')
    // A and B are highlighted and link to their profiles.
    const hits = table.findAll('.relation-table__cell--hit')
    expect(hits.map((c) => c.text())).toEqual(['Сақаба(Шаңия)', 'Дауыл'])
    expect(table.find('a[href="/person/1012"]').attributes('title')).toBe('Сақаба(Шаңия)')
    expect(table.find('a[href="/person/110"]').exists()).toBe(true)
    // Header actions.
    expect(wrapper.find('.relation__actions a[href="/tree/1012"]').exists()).toBe(true)
  })

  it('one id only', async () => {
    await mountAt('/relation?a=1012')
    expect(inputs()[0].element.value).toBe('Сақаба(Шаңия)')
    expect(inputs()[1].element.value).toBe('')
    expect(wrapper.find('table').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('.relation__status').exists()).toBe(false)
  })

  it('invalid and unknown ids', async () => {
    await mountAt('/relation?a=abc&b=999999')
    expect(urls().some((u) => u.includes('abc'))).toBe(false)
    expect(inputs()[0].element.value).toBe('')
    expect(inputs()[1].element.value).toBe('')
    const errors = wrapper.findAll('.relation__field-error')
    expect(errors).toHaveLength(1)
    expect(wrapper.findAll('.relation__field')[1].text()).toContain('Человек не найден или скрыт')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('an unknown id next to a known one shows no result', async () => {
    await mountAt('/relation?a=1012&b=999999')
    expect(wrapper.findAll('.relation__field')[1].text()).toContain('Человек не найден или скрыт')
    expect(wrapper.find('.relation__result').exists()).toBe(false)
  })

  it('a failed name request is filled from the loaded line', async () => {
    let calls = 0
    overrides.set('/persons/610', () => {
      // First request (the field name) fails; the chain's request succeeds.
      if (++calls === 1) throw networkError()
      return { data: { ...db.get(610) } }
    })
    await mountAt('/relation?a=1012&b=610')
    expect(inputs()[1].element.value).toBe('Дауыл')
    expect(wrapper.find('.relation__field-error').exists()).toBe(false)
    expect(headline().text()).toBe('Сақаба(Шаңия) и Дауыл — родственники через Байғазы')
  })

  it('a failed name request alone offers retry', async () => {
    let failing = true
    overrides.set('/persons/1012', () => {
      if (failing) throw networkError()
      return { data: { ...db.get(1012) } }
    })
    await mountAt('/relation?a=1012')
    const err = wrapper.find('.relation__field-error')
    expect(err.text()).toContain('Не удалось загрузить')
    failing = false
    await err.find('button').trigger('click')
    await flushPromises()
    expect(inputs()[0].element.value).toBe('Сақаба(Шаңия)')
    expect(wrapper.find('.relation__field-error').exists()).toBe(false)
  })

  it('same person', async () => {
    await mountAt('/relation?a=610&b=610')
    expect(wrapper.find('.relation__message').text()).toBe('Это один и тот же человек')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('renders a table header with both line names', async () => {
    await mountAt('/relation?a=1012&b=610')
    const ths = wrapper.findAll('.relation-table thead th').map((th) => th.text())
    expect(ths).toEqual(['Колено', 'Линия Сақаба(Шаңия)', 'Линия Дауыл'])
  })

  it('fills the common ancestor row across the table', async () => {
    await mountAt('/relation?a=1012&b=610')
    const tr = wrapper.find('.relation-table tbody tr')
    expect(tr.classes()).toContain('relation-table__row--ancestor')
    const cells = tr.findAll('td')
    expect(cells).toHaveLength(1)
    expect(cells[0].attributes('colspan')).toBe('2')
    expect(cells[0].text()).toBe('Байғазы — общий предок')
    expect(cells[0].find('strong, .relation-table__ancestor-text').exists()).toBe(true)
  })

  it('relation page uses the paper background', async () => {
    const { default: router } = await import('../router')
    expect(router.getRoutes().find((r) => r.name === 'relation').meta.paper).toBe(true)
  })

  it('ancestor', async () => {
    await mountAt('/relation?a=610&b=110')
    expect(headline().text()).toBe('Дауыл — потомок в 6-м колене, Байғазы — предок в 6-м колене')
    // One line, from the ancestor (gen 7) down to the person (gen 13).
    const rows = wrapper.findAll('.relation-table tbody tr')
    expect(rows).toHaveLength(7)
    expect(rows[0].text()).toContain('Байғазы')
    expect(rows[6].text()).toContain('Дауыл')
    expect(rows.map((r) => r.find('th').text())).toEqual(['7', '8', '9', '10', '11', '12', '13'])
    expect(wrapper.findAll('.relation-table__cell--hit').map((c) => c.text())).toEqual(['Байғазы', 'Дауыл'])
  })

  it('no common ancestor between different roots', async () => {
    seed([P(9, '4455', null)])
    await mountAt('/relation?a=610&b=9')
    expect(wrapper.find('.relation__message').text()).toBe('Общего предка среди видимых записей нет')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('lines cut by a hidden record: no generation numbers', async () => {
    // 2000 is hidden (404); 2001 → 2010 and 2001 → 2011 are visible.
    seed([P(2001, 'Жоғары', 2000), P(2010, 'Бірінші', 2001), P(2011, 'Екінші', 2001)])
    await mountAt('/relation?a=2010&b=2011')
    // The term holds on a cut line (it only needs the distances below the ancestor).
    expect(headline().text()).toBe('Бірінші и Екінші — братья')
    // No «N колено» for the ancestor: positions are not real generations.
    expect(wrapper.find('.relation__summary').text()).toBe(
      'Общий предок — Жоғары. Бірінші ниже него на 1 колено, Екінші — на 1 колено.',
    )
    const ths = wrapper.findAll('.relation-table tbody th').map((th) => th.text())
    expect(ths).toEqual(['—', '—'])
  })

  it('network error shows retry', async () => {
    let failing = true
    overrides.set('/persons/92', () => {
      if (failing) throw networkError()
      return { data: { ...db.get(92) } }
    })
    await mountAt('/relation?a=1012&b=610')
    const alert = wrapper.find('.relation__error')
    expect(alert.text()).toContain('Не удалось загрузить линию')
    expect(wrapper.find('table').exists()).toBe(false)
    failing = false
    await alert.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.relation__error').exists()).toBe(false)
    expect(headline().text()).toBe('Сақаба(Шаңия) и Дауыл — родственники через Байғазы')
  })

  it('shows a searching state while the lines load', async () => {
    const release = holdUrl('/persons/92')
    await mountAt('/relation?a=1012&b=610')
    expect(wrapper.find('.relation__status').text()).toContain('Ищем общего предка…')
    release()
    await flushPromises()
    expect(wrapper.find('.relation__status').exists()).toBe(false)
    expect(headline().exists()).toBe(true)
  })
})

describe('RelationPage actions', () => {
  it('swap exchanges the query', async () => {
    await mountAt('/relation?a=1012&b=610')
    await wrapper.find('.relation__swap').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ a: '610', b: '1012' })
    expect(inputs()[0].element.value).toBe('Дауыл')
    expect(inputs()[1].element.value).toBe('Сақаба(Шаңия)')
    expect(headline().text()).toBe('Дауыл и Сақаба(Шаңия) — родственники через Байғазы')
  })

  it('swap with one id moves it to the other side', async () => {
    await mountAt('/relation?a=1012')
    await wrapper.find('.relation__swap').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ b: '1012' })
  })

  it('selecting a person writes the query', async () => {
    await mountAt('/relation?a=1012')
    const before = api.get.mock.calls.length
    wrapper.findAllComponents(PersonPicker)[1].vm.$emit('select', { ...db.get(610) })
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ a: '1012', b: '610' })
    expect(headline().text()).toBe('Сақаба(Шаңия) и Дауыл — родственники через Байғазы')
    // The selected record is not fetched again just for its name: its line is one request.
    const after = urls().slice(before)
    expect(after.filter((u) => u.startsWith('/persons/610'))).toEqual(['/persons/610/ancestors'])
  })

  it('reset clears the query', async () => {
    await mountAt('/relation?a=1012&b=610')
    await wrapper.find('.relation__reset').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
    expect(inputs()[0].element.value).toBe('')
    expect(wrapper.find('.relation__result').exists()).toBe(false)
  })

  it('share copies the relation link', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await mountAt('/relation?a=1012&b=610')
    await wrapper.find('.relation__share').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/relation?a=1012&b=610`)
    expect(wrapper.find('.relation__toast').text()).toBe('Ссылка скопирована')
  })

  it('a missing person wins over a failed line: no «Retry» that can never succeed', async () => {
    overrides.set('/persons/92', () => {
      throw networkError()
    })
    await mountAt('/relation?a=999999&b=610')
    expect(wrapper.findAll('.relation__field')[0].text()).toContain('Человек не найден или скрыт')
    expect(wrapper.find('.relation__error').exists()).toBe(false)
    expect(wrapper.find('.relation__result').exists()).toBe(false)
    // Both ways round.
    wrapper.unmount()
    await mountAt('/relation?a=610&b=999999')
    expect(wrapper.find('.relation__error').exists()).toBe(false)
    expect(wrapper.find('.relation__result').exists()).toBe(false)
  })

  it('the person themself failing (not 404) is still an error with retry', async () => {
    let failing = true
    overrides.set('/persons/1012', () => {
      if (failing) throw networkError()
      return { data: { ...db.get(1012) } }
    })
    await mountAt('/relation?a=1012&b=610')
    expect(wrapper.find('.relation__error').exists()).toBe(true)
    failing = false
    await wrapper.find('.relation__error button').trigger('click')
    await flushPromises()
    expect(headline().text()).toBe('Сақаба(Шаңия) и Дауыл — родственники через Байғазы')
  })

  it('a newer query wins over a slower earlier one', async () => {
    const release = holdUrl('/persons/92')
    await mountAt('/relation?a=1012&b=610')
    seed([P(9, '4455', null)])
    await router.replace({ query: { a: '9', b: '9' } })
    await flushPromises()
    expect(wrapper.find('.relation__message').text()).toBe('Это один и тот же человек')
    release()
    await flushPromises()
    expect(wrapper.find('.relation__message').text()).toBe('Это один и тот же человек')
    expect(headline().exists()).toBe(false)
  })
})

describe('RelationPage summary wording', () => {
  it('English: lowercase «generation N» mid-sentence', async () => {
    i18n.global.locale.value = 'en'
    await mountAt('/relation?a=1012&b=610')
    const summary = wrapper.find('.relation__summary').text()
    expect(summary).toContain('The common ancestor is Байғазы, generation 7.')
    expect(summary).not.toContain('Generation')
  })

  it('Kazakh keeps «7-буын»', async () => {
    i18n.global.locale.value = 'kk'
    await mountAt('/relation?a=1012&b=610')
    expect(wrapper.find('.relation__summary').text()).toContain('Байғазы, 7-буын.')
  })
})

describe('RelationPage after a user change', () => {
  it('a logout while open recomputes without the records loaded for the user', async () => {
    const auth = useAuthStore()
    auth.token = 'token'
    await mountAt('/relation?a=1012&b=610')
    expect(headline().exists()).toBe(true)
    db.delete(1012) // private: hidden from the anonymous visitor
    const before = urls().filter((u) => u === '/persons/1012').length
    auth.logout()
    await flushPromises()
    expect(urls().filter((u) => u === '/persons/1012').length).toBeGreaterThan(before)
    expect(wrapper.findAll('.relation__field')[0].text()).toContain('Человек не найден или скрыт')
    expect(inputs()[0].element.value).toBe('')
    expect(wrapper.find('.relation__result').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Сақаба(Шаңия)')
  })
})

describe('/path', () => {
  it('/path redirects to /relation keeping the query', async () => {
    const r = createRouter({ history: createMemoryHistory(), routes })
    await r.push('/path?a=1012&b=610')
    expect(r.currentRoute.value.path).toBe('/relation')
    expect(r.currentRoute.value.query).toEqual({ a: '1012', b: '610' })
  })
})

describe('RelationPage wives', () => {
  it('through a branch mother: headline and «мать —» under it', async () => {
    await mountAt('/relation?a=110&b=111')
    expect(headline().text()).toBe('Байғазы и Барғана — братья')
    expect(wrapper.find('.relation__via-mother').text()).toBe('мать — Күнбөпе')
    // the sons right under the common ancestor are marked with their mother
    expect(wrapper.find('.relation-table').text()).toContain('мать: Күнбөпе')
  })

  it('A = wife, B = her son\'s descendant: «мать ветки»', async () => {
    await mountAt('/relation?a=109&b=1012')
    expect(headline().text()).toBe('Күнбөпе — мать ветки, из которой Сақаба(Шаңия)')
    // her son's row says so
    expect(wrapper.find('.relation-table').text()).toContain('мать: Күнбөпе')
  })

  const spouses = () => wrapper.findAll('.relation__spouses').map((p) => p.text())

  it('A = wife, B = her husband\'s direct son: the husband is the ancestor, not her', async () => {
    await mountAt('/relation?a=109&b=112')
    expect(headline().text()).toBe('18.Жанжігіт — предок Жанторы, на 1 колено выше')
    expect(headline().text()).not.toContain('Күнбөпе')
    expect(spouses()).toEqual(['18.Жанжігіт и Күнбөпе — муж и жена'])
    expect(inputs()[0].element.value).toBe('Күнбөпе')
    // the husband's row is the highlighted one
    expect(wrapper.findAll('.relation-table__cell--hit').map((c) => c.text())).toEqual(['18.Жанжігіт', 'Жанторы'])
  })

  it('A = wife, B = a co-wife\'s son: the husband is the ancestor', async () => {
    await mountAt('/relation?a=113&b=110')
    expect(headline().text()).toBe('18.Жанжігіт — предок Байғазы, на 1 колено выше')
    expect(spouses()).toEqual(['18.Жанжігіт и Айғаным — муж и жена'])
  })

  it('A = wife, B = her husband\'s father: he is the ancestor of the husband', async () => {
    await mountAt('/relation?a=109&b=92')
    expect(headline().text()).toBe('N92 — предок 18.Жанжігіт, на 1 колено выше')
    expect(spouses()).toEqual(['18.Жанжігіт и Күнбөпе — муж и жена'])
    // the single line is the husband's
    expect(wrapper.find('.relation-table thead').text()).toContain('18.Жанжігіт')
    expect(wrapper.find('.relation-table thead').text()).not.toContain('Күнбөпе')
  })

  it('own son\'s line is unchanged: «мать ветки», no spouses note', async () => {
    await mountAt('/relation?a=109&b=110')
    expect(headline().text()).toBe('Күнбөпе — мать ветки, из которой Байғазы')
    expect(spouses()).toEqual([])
  })

  it('a branch mother and her son\'s wife: the sentence names the son', async () => {
    seed([{ ...P(114, 'Келін', 110), kind: 'wife' }])
    await mountAt('/relation?a=109&b=114')
    expect(headline().text()).toBe('Күнбөпе — мать ветки, из которой Байғазы')
    expect(spouses()).toEqual(['Байғазы и Келін — муж и жена'])
  })

  it('common ancestor with a wife: her husband is the one at the колено', async () => {
    seed([P(95, 'Басқа', 89)])
    await mountAt('/relation?a=109&b=95')
    expect(headline().text()).toBe('18.Жанжігіт и Басқа — родственники через Абақ')
    expect(spouses()).toEqual(['18.Жанжігіт и Күнбөпе — муж и жена'])
    const summary = wrapper.find('.relation__summary').text()
    expect(summary).not.toContain('Күнбөпе')
    expect(summary).toContain('18.Жанжігіт ниже него на 2 колена')
    const head = wrapper.find('.relation-table thead').text()
    expect(head).toContain('18.Жанжігіт')
    expect(head).not.toContain('Күнбөпе')
    expect(wrapper.findAll('.relation-table__cell--hit').map((c) => c.text())).toEqual(['Басқа', '18.Жанжігіт'])
  })

  it('B = wife in the common case', async () => {
    seed([P(95, 'Басқа', 89)])
    await mountAt('/relation?a=95&b=113')
    expect(headline().text()).toBe('Басқа и 18.Жанжігіт — родственники через Абақ')
    expect(spouses()).toEqual(['18.Жанжігіт и Айғаным — муж и жена'])
  })

  it('a wife and her husband: «жена», not «один и тот же человек»', async () => {
    await mountAt('/relation?a=109&b=103')
    expect(wrapper.find('.relation__message').text()).toBe('18.Жанжігіт и Күнбөпе — муж и жена')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('two wives of one husband', async () => {
    await mountAt('/relation?a=109&b=113')
    expect(wrapper.find('.relation__message').text()).toBe('Күнбөпе и Айғаным — жёны одного мужа (18.Жанжігіт)')
  })

  it('the same person twice keeps «один и тот же человек»', async () => {
    await mountAt('/relation?a=110&b=110')
    expect(wrapper.find('.relation__message').text()).toBe('Это один и тот же человек')
  })
})

describe('RelationPage kinship terms', () => {
  const F = (id, name, parent_id) => ({ ...P(id, name, parent_id), gender: 'f' })
  const jeti = () => wrapper.find('.relation__jeti')
  const summary = () => wrapper.find('.relation__summary')

  it('brothers of one mother: the term is the headline, names bold; summary, «мать —» and жеті ата below', async () => {
    await mountAt('/relation?a=110&b=111')
    expect(headline().text()).toBe('Байғазы и Барғана — братья')
    expect(headline().findAll('strong').map((s) => s.text())).toEqual(['Байғазы', 'Барғана'])
    expect(summary().text()).toContain('Общий предок — 18.Жанжігіт')
    expect(wrapper.find('.relation__via-mother').text()).toBe('мать — Күнбөпе')
    expect(jeti().text()).toBe('В пределах жеті ата — близкая родня')
  })

  it('brothers in Kazakh and English', async () => {
    i18n.global.locale.value = 'kk'
    await mountAt('/relation?a=110&b=111')
    expect(headline().text()).toBe('Байғазы және Барғана — туған бауырлар')
    wrapper.unmount()
    i18n.global.locale.value = 'en'
    await mountAt('/relation?a=110&b=111')
    expect(headline().text()).toBe('Байғазы and Барғана are brothers')
  })

  it('different mothers: half brothers; a mother unknown: plain brothers', async () => {
    seed([P(115, 'Тоқтар', 113)])
    await mountAt('/relation?a=110&b=115')
    expect(headline().text()).toBe('Байғазы и Тоқтар — единокровные братья')
    wrapper.unmount()
    await mountAt('/relation?a=110&b=112')
    expect(headline().text()).toBe('Байғазы и Жанторы — братья')
  })

  it('brother and sister (a daughter)', async () => {
    seed([F(116, 'Ақбала', 109)])
    await mountAt('/relation?a=110&b=116')
    expect(headline().text()).toBe('Байғазы и Ақбала — брат и сестра')
  })

  it('cousins', async () => {
    seed([F(200, 'Әлия', 111)])
    await mountAt('/relation?a=125&b=200')
    expect(headline().text()).toBe('N125 и Әлия — двоюродные брат и сестра')
    expect(summary().text()).toContain('Общий предок — 18.Жанжігіт')
    expect(jeti().text()).toBe('В пределах жеті ата — близкая родня')
  })

  it('uncle and nephew', async () => {
    await mountAt('/relation?a=111&b=125')
    expect(headline().text()).toBe('Барғана — дядя, N125 — племянник')
    expect(headline().findAll('strong').map((s) => s.text())).toEqual(['Барғана', 'N125'])
  })

  it('father and son, father and daughter: no жеті ата line', async () => {
    await mountAt('/relation?a=125&b=110')
    expect(headline().text()).toBe('N125 — сын, Байғазы — отец')
    expect(jeti().exists()).toBe(false)
    wrapper.unmount()
    seed([F(201, 'Ақбөпе', 110)])
    await mountAt('/relation?a=110&b=201')
    expect(headline().text()).toBe('Байғазы — отец, Ақбөпе — дочь')
    expect(jeti().exists()).toBe(false)
  })

  it('a daughter as the ancestor: no term (the table has only male ancestors), old headline', async () => {
    seed([F(202, 'Ақбөпе', 110), P(203, 'Немере', 202)])
    await mountAt('/relation?a=202&b=203')
    expect(headline().text()).toBe('Ақбөпе — предок Немере, на 1 колено выше')
    expect(headline().find('strong').exists()).toBe(false)
  })

  it('through a daughter (жиен): grandfather → daughter → grandson has no term', async () => {
    seed([F(202, 'Ақбөпе', 110), P(203, 'Немере', 202)])
    await mountAt('/relation?a=110&b=203')
    expect(headline().text()).toBe('Байғазы — предок Немере, на 2 колена выше')
    expect(headline().find('strong').exists()).toBe(false)
  })

  it('through a daughter (жиен): a sister\'s son and her brother have no term and no жеті ата line', async () => {
    seed([F(116, 'Ақбала', 109), P(117, 'Жиен', 116)])
    await mountAt('/relation?a=110&b=117')
    expect(headline().text()).toBe('Байғазы и Жиен — родственники через 18.Жанжігіт')
    expect(summary().text()).toContain('Общий предок — 18.Жанжігіт')
    expect(jeti().exists()).toBe(false)
  })

  it('a daughter at the end of the line is fine: brother and his brother\'s daughter', async () => {
    seed([F(204, 'Қызы', 111)])
    await mountAt('/relation?a=110&b=204')
    expect(headline().text()).toBe('Байғазы — дядя, Қызы — племянница')
  })

  it('a wife on either side: no term, the spouse note and «мать ветки» as before', async () => {
    seed([P(95, 'Басқа', 89)])
    await mountAt('/relation?a=95&b=113')
    expect(headline().text()).toBe('Басқа и 18.Жанжігіт — родственники через Абақ')
    expect(wrapper.find('.relation__spouses').text()).toBe('18.Жанжігіт и Айғаным — муж и жена')
    expect(jeti().exists()).toBe(false)
    wrapper.unmount()
    await mountAt('/relation?a=109&b=110')
    expect(headline().text()).toBe('Күнбөпе — мать ветки, из которой Байғазы')
    wrapper.unmount()
    await mountAt('/relation?a=109&b=112')
    expect(headline().text()).toBe('18.Жанжігіт — предок Жанторы, на 1 колено выше')
  })

  it('no term for the pair (5/6): the old headline and summary, the жеті ата line still shown', async () => {
    await mountAt('/relation?a=1012&b=610')
    expect(headline().text()).toBe('Сақаба(Шаңия) и Дауыл — родственники через Байғазы')
    expect(headline().find('strong').exists()).toBe(false)
    expect(summary().text()).toContain('Общий предок — Байғазы')
    expect(jeti().text()).toBe('В пределах жеті ата — близкая родня')
  })

  it('very distant, no term (12/9): the old headline and «За пределами жеті ата»', async () => {
    seed([P(1100, 'Немере', 1012), ...chain([84, 400, 401, 402, 403, 404, 405, 406, 407, 408]).slice(1)])
    await mountAt('/relation?a=1100&b=408')
    expect(headline().text()).toBe('Немере и N408 — родственники через Алаш')
    expect(summary().text()).toContain('Общий предок — Алаш')
    expect(jeti().text()).toBe('За пределами жеті ата')
  })

  it('distant cousins: the fallback term and «за пределами жеті ата»', async () => {
    seed(chain([89, 300, 301, 302, 303, 304, 305, 306, 307]).slice(1))
    await mountAt('/relation?a=1012&b=307')
    expect(headline().text()).toBe('Сақаба(Шаңия) и N307 — дальняя родня: общий предок 8 колен назад')
    expect(jeti().text()).toBe('За пределами жеті ата')
  })

  it('far terms in Kazakh: no ordinals, «N буын жоғарыдағы / төмендегі»', async () => {
    i18n.global.locale.value = 'kk'
    // ids clear of CHAIN_610 (it has 301)
    seed(chain([89, 3000, 3001, 3002, 3003, 3004, 3005, 3006, 3007]).slice(1))
    await mountAt('/relation?a=1012&b=3007')
    expect(headline().text()).toBe('Сақаба(Шаңия) және N3007 — 8 буын жоғарыдағы атадан қосылатын ағайын')
    wrapper.unmount()
    await mountAt('/relation?a=610&b=110')
    expect(headline().text()).toBe('Дауыл — 6 буын төмендегі ұрпақ, Байғазы — 6 буын жоғарыдағы ата')
  })

  it('cousins 21 generations apart: «21 колено назад»', async () => {
    const ids = (from) => Array.from({ length: 21 }, (_, i) => from + i)
    seed([...chain([84, ...ids(700)]).slice(1), ...chain([84, ...ids(800)]).slice(1)])
    await mountAt('/relation?a=720&b=820')
    expect(headline().text()).toBe('N720 и N820 — дальняя родня: общий предок 21 колено назад')
  })
})

describe('RelationPage on phone (RelationPhone)', () => {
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

  it('short summary with bold ancestor, pill above the grid, chips, no headline', async () => {
    await mountAsPhone('/relation?a=1012&b=610')
    const summary = wrapper.find('.relation__summary')
    expect(summary.text()).toBe('Общий предок — Байғазы, 7 колено. Ниже на 5 и 6 колен.')
    expect(summary.find('strong').text()).toBe('Байғазы')
    expect(headline().exists()).toBe(false)
    const pill = wrapper.find('.relation__lca-pill')
    expect(pill.text()).toBe('Байғазы')
    expect(pill.attributes('href')).toBe('/person/110') // Байғазы, the common ancestor
    expect(pill.attributes('title')).toBe('Байғазы')
    expect(wrapper.find('tr.relation-table__row--ancestor').exists()).toBe(false)
    const links = wrapper.findAll('tbody tr.relation-table__row a')
    expect(links.length).toBeGreaterThan(0)
    for (const a of links) expect(a.classes()).toContain('relation-table__link--chip')
    expect(wrapper.find('.relation__actions').text()).toBe('ПоделитьсяВ дереве')
  })

  it('a kinship term is the headline on phone too, above the short summary', async () => {
    await mountAsPhone('/relation?a=110&b=111')
    expect(headline().text()).toBe('Байғазы и Барғана — братья')
    expect(wrapper.find('.relation__summary').text()).toBe('Общий предок — 18.Жанжігіт, 6 колено. Ниже на 1 и 1 колено.')
    expect(wrapper.find('.relation__jeti').exists()).toBe(true)
  })

  it('grid numbering starts at the first line generation (the ancestor row is gone)', async () => {
    await mountAsPhone('/relation?a=1012&b=610')
    const nums = wrapper.findAll('tbody tr.relation-table__row').map((r) => r.find('th').text())
    expect(nums).toEqual(['8', '9', '10', '11', '12', '13'])
  })

  it('ancestor as one side: keeps the headline (no summary), single line of chips, no pill', async () => {
    await mountAsPhone('/relation?a=110&b=1012')
    expect(wrapper.find('.relation__summary').exists()).toBe(false)
    expect(headline().exists()).toBe(true)
    expect(wrapper.find('.relation__lca-pill').exists()).toBe(false)
    expect(wrapper.find('table').exists()).toBe(true)
    expect(wrapper.find('.relation__actions').text()).toBe('ПоделитьсяВ дереве')
    const links = wrapper.findAll('tbody tr.relation-table__row a')
    expect(links.length).toBeGreaterThan(0)
    for (const a of links) expect(a.classes()).toContain('relation-table__link--chip')
  })

  it('desktop keeps the full summary and plain cells', async () => {
    await mountAt('/relation?a=1012&b=610')
    expect(wrapper.find('.relation__summary').text()).toContain('ниже него на')
    expect(wrapper.find('tr.relation-table__row--ancestor').text()).toContain('общий предок')
    expect(wrapper.find('.relation-table__link--chip').exists()).toBe(false)
    expect(wrapper.find('.relation__lca-pill').exists()).toBe(false)
    expect(headline().exists()).toBe(true)
    expect(wrapper.find('.relation__actions').text()).toContain('Открыть в дереве')
  })
})
