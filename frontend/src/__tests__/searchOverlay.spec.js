/**
 * SearchOverlay (board TumSearch): filters, father tally, result cards,
 * keyboard (Esc, focus trap, ↑/↓/Enter) and Enter picking only results of
 * the current text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

import api from '../api'
import appI18n from '../i18n/index.js'
import { useUiStore } from '../stores/ui'
import { useAuthStore } from '../stores/auth'
import SearchOverlay from '../components/shell/SearchOverlay.vue'

const Blank = { template: '<div />' }
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled])'

let wrapper
let router
let outside
let ui
/** Answers of /persons/search, by the params it was called with. */
let searchAnswer
let searchHeaders = {}

let ZHUZ
const RU = [{ id: 3, name: 'Керей' }, { id: 4, name: 'Найман' }]

function routeApi() {
  api.get.mockImplementation(async (url, opts) => {
    if (url === '/tree/roots') return { data: [{ id: 84, name: 'Алаш' }] }
    if (url === '/persons/84/children') return { data: ZHUZ }
    if (url === '/persons/86/children') return { data: RU }
    if (url === '/persons/search') return { data: await searchAnswer(opts.params), headers: searchHeaders }
    throw new Error('unexpected ' + url)
  })
}

async function mountOverlay() {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Blank },
      { path: '/:rest(.*)*', component: Blank },
    ],
  })
  router.push('/')
  await router.isReady()
  wrapper = mount(SearchOverlay, {
    global: { plugins: [router, appI18n], stubs: { teleport: true } },
    attachTo: document.body,
  })
  await flushPromises()
}

async function open() {
  await mountOverlay()
  ui.openSearch()
  await flushPromises()
  return wrapper.find('input.name-input')
}

/** Type into an input and let the 250ms debounce fire. */
async function type(input, text) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await input.setValue(text)
  vi.advanceTimersByTime(300)
  vi.useRealTimers()
  await flushPromises()
}

const key = (target, init) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))

const sakaba = { id: 1012, name: 'Сақаба', alt_name: 'Шаңия' }
const KUSAIYN = [
  { id: 1030, name: 'Құсайын', children_count: 11, father: sakaba, generation: 13, path: [{ id: 86, name: 'Орта жүз' }, sakaba] },
  { id: 1017, name: 'Құсайын', children_count: 0, father: sakaba, generation: 13, path: [{ id: 86, name: 'Орта жүз' }, sakaba] },
  { id: 1365, name: 'Құсайын', children_count: 8, father: { id: 1351, name: 'Бүркітбай' }, generation: 12, path: [] },
]

beforeEach(() => {
  vi.clearAllMocks()
  ZHUZ = [{ id: 85, name: 'Ұлы жүз' }, { id: 86, name: 'Орта жүз' }]
  setActivePinia(createPinia())
  ui = useUiStore()
  appI18n.global.locale.value = 'ru'
  // results carry the query so a test can tell which query they belong to
  searchHeaders = {}
  searchAnswer = (params) => [{ id: (params.q || '').length, name: params.q }]
  routeApi()
  outside = document.createElement('button')
  document.body.appendChild(outside)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  outside.remove()
  vi.useRealTimers()
})

const searchCalls = () => api.get.mock.calls.filter(([url]) => url === '/persons/search')

describe('SearchOverlay window', () => {
  it('has the title, four fields and focuses the name', async () => {
    const input = await open()
    expect(wrapper.find('h2').text()).toBe('Найти человека')
    expect(wrapper.findAll('.fields label').map((l) => l.find('.label').text())).toEqual([
      'Жүз', 'Род', 'Имя', 'Имя отца',
    ])
    expect(wrapper.find('input.father-input').attributes('placeholder')).toBe('уточнит поиск')
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.find('.hint').exists()).toBe(false)
  })

  it('says «20+» and marks the tally partial when the server truncated', async () => {
    searchAnswer = () => Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `Құсайын${i}`, father: sakaba, generation: 13, path: [] }))
    searchHeaders = { 'x-search-truncated': 'true' }
    const input = await open()
    await type(input, 'Құсайын')
    expect(wrapper.find('.found').text()).toBe('Найдено 20+ · уточните поиск')
    expect(wrapper.find('.tally').text()).toMatch(/…$/)
  })

  it('shows the alternative name in results', async () => {
    searchAnswer = () => [{ id: 1, name: 'Сақаба', alt_name: 'Шаңия' }]
    const input = await open()
    await type(input, 'Сақ')
    expect(wrapper.find('.result .person-name').text()).toBe('Сақаба (Шаңия)')
  })

  it('shows the count, the father tally and the cards with duplicates flagged', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    await type(input, 'Құсайын')
    expect(wrapper.find('.found').text()).toBe('Найдено 3 · ищет и по вариантам имени')
    expect(wrapper.find('.hint').text()).toBe(
      'Клик по результату раскрывает дерево до этого человека и выделяет его линию.',
    )
    const tally = wrapper.findAll('.tally button').map((b) => b.text())
    expect(tally).toEqual(['Сақаба ×2', 'Бүркітбай'])
    expect(wrapper.find('.tally').text()).toContain('Отец:')
    const cards = wrapper.findAll('.result-card')
    expect(cards).toHaveLength(3)
    expect(cards.map((c) => c.classes().includes('is-dup'))).toEqual([true, true, false])
    expect(cards[0].find('.meta').text()).toBe('отец — Сақаба · 13 колено · 11 детей')
    expect(cards[0].find('.path').text()).toBe('Орта жүз › Сақаба (Шаңия)')
  })

  it('clicking a father name in the tally fills the father field and searches', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    await type(input, 'Құсайын')
    await wrapper.findAll('.tally button')[1].trigger('click')
    await flushPromises()
    expect(wrapper.find('input.father-input').element.value).toBe('Бүркітбай')
    expect(searchCalls().at(-1)[1].params).toEqual({ q: 'Құсайын', father: 'Бүркітбай' })
  })

  it('searches by the father field alone', async () => {
    searchAnswer = () => KUSAIYN
    await open()
    await type(wrapper.find('input.father-input'), 'Сақаба')
    expect(searchCalls().at(-1)[1].params).toEqual({ father: 'Сақаба' })
    expect(wrapper.findAll('.result-card')).toHaveLength(3)
  })

  it('sends nothing while both terms are shorter than two characters', async () => {
    const input = await open()
    await type(input, 'Қ')
    await type(wrapper.find('input.father-input'), 'С')
    expect(searchCalls()).toHaveLength(0)
    expect(wrapper.find('.error').exists()).toBe(false)
  })

  it('ru is disabled until a zhuz is chosen; choosing one loads its rus and searches with it', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    const [zhuz, ru] = wrapper.findAll('select')
    expect(zhuz.findAll('option').map((o) => o.text())).toEqual(['Любой жүз', 'Ұлы жүз', 'Орта жүз'])
    expect(ru.attributes('disabled')).toBeDefined()

    await type(input, 'Құсайын')
    await zhuz.setValue('86')
    await flushPromises()
    expect(ru.attributes('disabled')).toBeUndefined()
    expect(ru.findAll('option').map((o) => o.text())).toEqual(['Любой род', 'Керей', 'Найман'])
    expect(searchCalls().at(-1)[1].params).toEqual({ q: 'Құсайын', zhuz_id: 86 })

    await ru.setValue('3')
    await flushPromises()
    expect(searchCalls().at(-1)[1].params).toEqual({ q: 'Құсайын', zhuz_id: 86, ru_id: 3 })
  })

  it('results are a listbox; ↓ moves the selection and Enter opens it', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    await type(input, 'Құсайын')
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true)
    const opts = () => wrapper.findAll('[role="option"]')
    expect(opts().map((o) => o.attributes('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(wrapper.findAll('.result-card.is-active')).toHaveLength(0) // no ring until ↑/↓, as on the board
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.findAll('.result-card').map((c) => c.classes().includes('is-active'))).toEqual([false, true, false])
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(opts().map((o) => o.attributes('aria-selected'))).toEqual(['false', 'false', 'true'])
    expect(input.attributes('aria-activedescendant')).toBe(opts()[2].attributes('id'))
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/tree/1017')
    expect(ui.searchOpen).toBe(false)
  })

  it('clicking a result opens it in the tree', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    await type(input, 'Құсайын')
    await wrapper.findAll('[role="option"]')[2].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/tree/1365')
  })

  it('results of the previous text are dimmed and not clickable until the new answer arrives', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    await type(input, 'Құсайын')
    expect(wrapper.find('.results').classes()).not.toContain('is-stale')
    // new text, debounce not fired yet: the old list is still on screen
    await input.setValue('Құсайы')
    expect(wrapper.find('.results').classes()).toContain('is-stale')
    expect(wrapper.find('.results').attributes('aria-busy')).toBe('true')
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    await wrapper.findAll('[role="option"]')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(ui.searchOpen).toBe(true)
  })

  it('combobox attributes: aria-controls only while the list exists, on both text inputs', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    const father = wrapper.find('input.father-input')
    for (const el of [input, father]) {
      expect(el.attributes('aria-controls')).toBeUndefined()
    }
    expect(father.attributes('role')).toBe('combobox')
    expect(father.attributes('aria-autocomplete')).toBe('list')
    expect(father.attributes('aria-expanded')).toBe('false')
    await type(input, 'Құсайын')
    for (const el of [input, father]) {
      expect(el.attributes('aria-controls')).toBe('search-results')
      expect(el.attributes('aria-expanded')).toBe('true')
    }
    expect(wrapper.find('#search-results').exists()).toBe(true)
  })

  it('says nobody was found', async () => {
    searchAnswer = () => []
    const input = await open()
    await type(input, 'Жоқ')
    expect(wrapper.find('.nothing__title').text()).toBe('Никого не нашли: «Жоқ»')
  })

  it('the × button closes and reopening starts empty', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    await type(input, 'Құсайын')
    await wrapper.find('.close').trigger('click')
    await flushPromises()
    expect(ui.searchOpen).toBe(false)
    ui.openSearch()
    await flushPromises()
    expect(wrapper.find('input.name-input').element.value).toBe('')
    expect(wrapper.findAll('.result-card')).toHaveLength(0)
  })
})

describe('SearchOverlay keyboard', () => {
  it('Esc closes even when focus has left the dialog', async () => {
    await open()
    outside.focus()
    key(outside, { key: 'Escape' })
    await nextTick()
    expect(ui.searchOpen).toBe(false)
  })

  it('Shift+Tab with focus outside goes to the last control', async () => {
    await open()
    const els = wrapper.find('[role="dialog"]').element.querySelectorAll(FOCUSABLE)
    outside.focus()
    key(outside, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(els[els.length - 1])
  })

  it('Enter during the debounce searches the current text and picks from its results', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const input = await open()
    await input.setValue('ab')
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(wrapper.findAll('.result .person-name').map((b) => b.text())).toEqual(['ab'])

    await input.setValue('abc')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(searchCalls().at(-1)[1].params).toEqual({ q: 'abc' })
    expect(router.currentRoute.value.fullPath).toBe('/tree/3')
  })

  it('Enter while the current search is in flight waits for it', async () => {
    let resolveSearch
    searchAnswer = (params) =>
      new Promise((resolve) => {
        resolveSearch = () => resolve([{ id: params.q.length, name: params.q }])
      })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const input = await open()
    await input.setValue('abcd')
    vi.advanceTimersByTime(300)
    await input.trigger('keydown', { key: 'Enter' })
    expect(router.currentRoute.value.fullPath).toBe('/')
    resolveSearch()
    await flushPromises()
    expect(searchCalls()).toHaveLength(1)
    expect(router.currentRoute.value.fullPath).toBe('/tree/4')
  })

  it('Enter with a too-short query does nothing', async () => {
    const input = await open()
    await input.setValue('a')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(searchCalls()).toHaveLength(0)
    expect(router.currentRoute.value.fullPath).toBe('/')
  })
})

describe('before anything is typed', () => {
  const zhuz = (i) => wrapper.findAll('.zhuz')[i]

  it('offers the zhuz; choosing one lists its rus as links into the tree', async () => {
    ZHUZ[0].children_count = 0
    ZHUZ[1].children_count = 2
    await open()
    expect(wrapper.findAll('.zhuz').map((b) => b.findAll('span').map((x) => x.text()).join(' '))).toEqual(['Ұлы жүз пока не заполнен', 'Орта жүз родов: 2'])
    await zhuz(1).trigger('click')
    await flushPromises()
    expect(zhuz(1).attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('select')[0].element.value).toBe('86')
    expect(wrapper.findAll('.ru').map((a) => [a.text(), a.attributes('href')])).toEqual([
      ['Керей', '/tree/3'], ['Найман', '/tree/4'], ['Открыть в дереве: Орта жүз', '/tree/86'],
    ])
    expect(searchCalls()).toHaveLength(0)
    await zhuz(1).trigger('click')
    expect(wrapper.find('.ru').exists()).toBe(false)
    expect(wrapper.findAll('select')[0].element.value).toBe('')
  })

  it('opening a ru closes the window', async () => {
    await open()
    await zhuz(1).trigger('click')
    await flushPromises()
    await wrapper.find('.ru').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/tree/3')
    expect(ui.searchOpen).toBe(false)
  })

  it('an empty zhuz and a failed load say different things; retry works', async () => {
    await open()
    const ok = api.get.getMockImplementation()
    api.get.mockImplementation(async (url, o) => (url === '/persons/85/children' ? { data: [] } : url === '/persons/86/children' ? Promise.reject(new Error('net')) : ok(url, o)))
    await zhuz(0).trigger('click')
    await flushPromises()
    expect(wrapper.find('.branches__rus').text()).toContain('роды пока не добавлены')
    await zhuz(1).trigger('click')
    await flushPromises()
    expect(wrapper.find('.branches__rus').text()).toContain('Не удалось загрузить роды')
    api.get.mockImplementation(ok)
    await wrapper.find('.branches__retry').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.ru')).toHaveLength(3)
    expect(document.activeElement).toBe(zhuz(1).element)
  })

  it('gives way to the results and comes back when the field is cleared', async () => {
    searchAnswer = () => KUSAIYN
    const input = await open()
    await type(input, 'Құсайын')
    expect(wrapper.find('.branches').exists()).toBe(false)
    await type(input, '')
    expect(wrapper.find('.branches').exists()).toBe(true)
  })

  it('says when the zhuz could not be loaded and loads them again', async () => {
    api.get.mockRejectedValue(new Error('net'))
    const input = await open()
    expect(wrapper.find('.branches').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').text()).toContain('Не удалось загрузить жүзы')
    routeApi()
    await wrapper.find('.branches__retry').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.zhuz')).toHaveLength(2)
    expect(document.activeElement).toBe(input.element)
  })

  it('a link to the page already open closes the window too; ctrl-click does not', async () => {
    await mountOverlay()
    await router.push('/tree/3')
    ui.openSearch()
    await flushPromises()
    await zhuz(1).trigger('click')
    await flushPromises()
    await wrapper.find('.ru').trigger('click', { ctrlKey: true })
    expect(ui.searchOpen).toBe(true)
    await wrapper.find('.ru').trigger('click')
    await flushPromises()
    expect(ui.searchOpen).toBe(false)
  })

  it('refreshes the counts on every opening and does not deny clans kept under a wife', async () => {
    ZHUZ[1].children_count = 0
    await open()
    ui.closeSearch()
    await flushPromises()
    ZHUZ = [{ id: 86, name: 'Орта жүз', children_count: 2 }]
    const ok = api.get.getMockImplementation()
    api.get.mockImplementation(async (url, o) => (url === '/persons/86/children' ? { data: [{ id: 9, name: 'Ана', kind: 'wife' }] } : ok(url, o)))
    ui.openSearch()
    await flushPromises()
    expect(zhuz(0).text()).toContain('родов: 2')
    await zhuz(0).trigger('click')
    await flushPromises()
    expect(wrapper.find('.branches__rus').text()).toBe('Открыть в дереве: Орта жүз')
  })
})

describe('nothing found', () => {
  it('repeats what was asked; resetting the filters searches again', async () => {
    searchAnswer = (p) => (p.zhuz_id ? [] : KUSAIYN)
    const input = await open()
    await wrapper.findAll('.zhuz')[1].trigger('click')
    await flushPromises()
    await type(input, 'Құсайын')
    expect(wrapper.find('.nothing__title').text()).toBe('Никого не нашли: «Құсайын» · Орта жүз')
    expect(wrapper.find('.nothing').text()).toContain('қ и к')
    expect(wrapper.find('.nothing a').exists()).toBe(false)
    await wrapper.find('.nothing button').trigger('click')
    await flushPromises()
    expect(searchCalls().at(-1)[1].params).toEqual({ q: 'Құсайын' })
    expect(wrapper.findAll('.result-card')).toHaveLength(3)
    expect(document.activeElement).toBe(input.element)
  })

  it('offers to add a person only to a signed-in user', async () => {
    searchAnswer = () => []
    const input = await open()
    await type(input, 'Әбіл')
    expect(wrapper.find('.nothing__actions').exists()).toBe(false)
    useAuthStore().token = 'x'
    await type(input, 'Әбілқ')
    expect(wrapper.find('.nothing a').attributes('href')).toBe('/person/new')
  })
})
