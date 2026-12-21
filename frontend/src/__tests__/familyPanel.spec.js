/**
 * The family panel with a mocked API: what it shows, what it sends, and that
 * nothing typed is lost. The rules of the draft itself are in family.spec.js.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({ default: { get: vi.fn(), put: vi.fn() } }))

import api from '../api'
import i18n from '../i18n'
import { useAuthStore } from '../stores/auth'
import FamilyPanel from '../components/family/FamilyPanel.vue'
import PersonPicker from '../components/search/PersonPicker.vue'

const person = (id, name, extra = {}) => ({
  id, name, alt_name: null, parent_id: 1, kind: 'person', gender: 'm', sort_order: null, access: 'public', status: 'published',
  children_count: 0, mine: false, owner: false, locked: false, in_request: false, was_public: false, note: null, ...extra,
})
const wife = (id, name, extra = {}) => person(id, name, { kind: 'wife', gender: 'f', ...extra })
const family = (extra = {}) => ({
  head: person(1, 'Сақаба', { parent_id: 90, children_count: 3 }),
  wives: [],
  children: [person(10, 'Абай'), person(11, 'Берік', { children_count: 2 }), person(12, 'Рахым')],
  generation: 3,
  path: [{ id: 80, name: 'Керей' }, { id: 90, name: 'Сеңге' }],
  only_private: false,
  can_edit_head: false,
  request: null,
  changes: [],
  version: 'v1',
  ...extra,
})
const withWives = (extra = {}) =>
  family({
    wives: [wife(2, 'Айша', { children_count: 1 }), wife(3, 'Бану', { children_count: 1 })],
    children: [person(10, 'Абай', { parent_id: 2 }), person(11, 'Берік', { parent_id: 3 }), person(12, 'Рахым')],
    ...extra,
  })
const QUMAR = { id: 70, name: 'Құмар', kind: 'person', gender: 'm', access: 'public', status: 'published', path: [] }

let wrapper
let router
/** Answers of GET by path. */
let answers

async function open({ path = '/tree/1/family', id = 1, role = 'user', data = family() } = {}) {
  answers[`/families/${id}`] = data
  const auth = useAuthStore()
  auth.token = 'x'
  auth.user = { id: 5, role }
  const Blank = { template: '<div />' }
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tree/:id', name: 'tree-person', component: Blank },
      { path: '/tree/:id/family', name: 'tree-family', component: Blank },
      { path: '/person/:id', name: 'person-profile', component: Blank },
      { path: '/person/:id/edit', name: 'edit-person', component: Blank },
      { path: '/moderation', name: 'moderation', component: Blank },
      { path: '/requests', name: 'my-requests', component: Blank },
    ],
  })
  router.push(path)
  await router.isReady()
  const mounted = mount(FamilyPanel, {
    props: { personId: id },
    global: { plugins: [router, i18n] },
    attachTo: document.body,
  })
  // The panel is teleported to the body. A stubbed Teleport is of no use here:
  // it is made anew with every render, and the focus is lost with it.
  const page = new DOMWrapper(document.body)
  wrapper = {
    find: (s) => page.find(s),
    findAll: (s) => page.findAll(s),
    text: () => page.text(),
    findComponent: (c) => mounted.findComponent(c),
    emitted: (name) => mounted.emitted(name),
    unmount: () => mounted.unmount(),
    vm: mounted.vm,
  }
  await flushPromises()
  return wrapper
}

const button = (text, within = wrapper) => within.findAll('button').find((b) => b.text().includes(text))
const rows = () => wrapper.findAll('.row')
const inputOf = (r) => r.find('.row__name input')
const rowOf = (name) => rows().find((r) => inputOf(r).element.value === name)
const mark = (r) => r.find('.row__mark')
const byLabel = (text, within = wrapper) => within.find(`[aria-label="${text}"]`)
async function menuOf(name) {
  await byLabel(`Ещё: ${name}`).trigger('click')
  await flushPromises()
  return rowOf(name).find('.row__menu')
}
async function addChild(name) {
  await button('+ Добавить ребёнка').trigger('click')
  await flushPromises()
  const r = rows().at(-1)
  await inputOf(r).setValue(name)
  return r
}
async function toReview() {
  await wrapper.find('.family__main').trigger('click')
  await flushPromises()
}
async function send() {
  await wrapper.find('.family__main').trigger('click')
  await flushPromises()
}
const refuse = (status, data) => Promise.reject(Object.assign(new Error('refused'), status ? { response: { status, data } } : {}))
const dialog = () => wrapper.find('.confirm-panel')
const esc = async () => {
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await flushPromises()
}
async function moveTo(target) {
  wrapper.findComponent(PersonPicker).vm.$emit('select', target)
  await flushPromises()
  await wrapper.find('.move__actions .btn-primary').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'ru'
  answers = {}
  api.get.mockReset()
  api.put.mockReset()
  api.get.mockImplementation((url) => {
    const data = answers[url]
    if (data instanceof Error || data === undefined) return Promise.reject(data ?? Object.assign(new Error(url), { response: { status: 404 } }))
    return Promise.resolve({ data: JSON.parse(JSON.stringify(data)), headers: {} })
  })
  api.put.mockResolvedValue({ data: { request_id: 7, created: { n1: 100 } } })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('FamilyPanel: opening', () => {
  it('is a labelled modal with the family, focus on its title', async () => {
    await open({ data: family({ can_edit_head: true }) })
    const panel = wrapper.find('.family__panel')
    expect(panel.attributes()).toMatchObject({ role: 'dialog', 'aria-modal': 'true' })
    const title = wrapper.find(`[id="${panel.attributes('aria-labelledby')}"]`)
    expect(title.text()).toBe('Семья: Сақаба')
    expect(document.activeElement).toBe(title.element)
    expect(wrapper.find('.family__sub').text()).toBe('3 колено · Керей › Сеңге › Сақаба')
    expect(wrapper.find('a[href="/person/1/edit"]').text()).toContain('Сақаба: имя, титул, история')
    expect(rows().map((r) => inputOf(r).element.value)).toEqual(['Абай', 'Берік', 'Рахым'])
    expect(wrapper.text()).toContain('Дети по алфавиту. Сдвиньте стрелкой, чтобы задать порядок.')
    expect(wrapper.find('.family__main').element.disabled).toBe(true)
  })

  it('a line the server has cut short does not look like a whole one', async () => {
    await open({ data: family({ generation: 30, path: ['А', 'Б', 'В', 'Г'].map((name, i) => ({ id: 80 + i, name })) }) })
    expect(wrapper.find('.family__sub').text()).toBe('30 колено · … › Б › В › Г › Сақаба')
  })

  it.each([403, 400, 404])('a %s says there is nobody or no access, without a broken panel', async (status) => {
    await open({ data: Object.assign(new Error(), { response: { status } }) })
    expect(wrapper.find('[role="alert"]').text()).toBe('Такого человека нет или к нему нет доступа.')
    expect(wrapper.find('.family__foot').exists()).toBe(false)
    await byLabel('Закрыть').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('a failed request can be repeated', async () => {
    await open({ data: new Error('Network Error') })
    expect(wrapper.text()).toContain('Не удалось загрузить семью.')
    answers['/families/1'] = family()
    await button('Повторить').trigger('click')
    await flushPromises()
    expect(rows()).toHaveLength(3)
  })

  it('an answer after the panel is gone does nothing', async () => {
    let answer
    api.get.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    await open()
    const error = vi.spyOn(console, 'error')
    const warn = vi.spyOn(console, 'warn')
    wrapper.unmount()
    answer({ data: family() })
    await flushPromises()
    expect(error).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    error.mockRestore()
    warn.mockRestore()
    wrapper = null
  })

  it('opened on a wife: the family of her husband, scrolled to her', async () => {
    const seen = []
    Element.prototype.scrollIntoView = function () { seen.push(this) }
    try {
      await open({ id: 3, path: '/tree/3/family', data: withWives() })
      expect(wrapper.find('.family__title').text()).toBe('Семья: Сақаба')
      expect(seen).toEqual([rowOf('Бану').element])
    } finally {
      delete Element.prototype.scrollIntoView
    }
  })

  it('?add=1 begins with an empty row and focus in it; on a wife the child is hers', async () => {
    await open({ path: '/tree/1/family?add=1' })
    expect(rows()).toHaveLength(4)
    expect(document.activeElement).toBe(inputOf(rows()[3]).element)
    wrapper.unmount()
    await open({ path: '/tree/2/family?add=1', id: 2, data: withWives() })
    await inputOf(rowOf('')).setValue('Ержан')
    await toReview()
    await send()
    expect(api.put.mock.calls[0][1].changes[0]).toMatchObject({ op: 'add', parent: { id: 2 } })
  })

  it('?add=1 while the panel is open: one empty row, the same one the next time', async () => {
    await open()
    await inputOf(rowOf('Абай')).setValue('Абайхан')
    await router.replace('/tree/1/family?add=1')
    await flushPromises()
    expect(rows()).toHaveLength(4)
    expect(document.activeElement).toBe(inputOf(rows()[3]).element)
    inputOf(rows()[0]).element.focus()
    await router.replace('/tree/1/family')
    await router.replace('/tree/1/family?add=1')
    await flushPromises()
    expect(rows()).toHaveLength(4)
    expect(document.activeElement).toBe(inputOf(rows()[3]).element)
    await inputOf(rows()[3]).setValue('Ержан')
    await toReview()
    await router.replace('/tree/1/family')
    await router.replace('/tree/1/family?add=1')
    await flushPromises()
    expect(rows()).toHaveLength(5) // back from the review
    expect(rowOf('Абайхан')).toBeDefined()
  })

  it('a daughter has no «+ Добавить жену», nor has a wife', async () => {
    await open()
    expect(button('+ Добавить жену')).toBeDefined()
    wrapper.unmount()
    await open({ data: family({ head: person(1, 'Айгүл', { gender: 'f' }) }) })
    expect(button('+ Добавить ребёнка')).toBeDefined()
    expect(button('+ Добавить жену')).toBeUndefined()
    wrapper.unmount()
    await open({ data: family({ head: wife(1, 'Айша') }) })
    expect(button('+ Добавить жену')).toBeUndefined()
  })

  it('focus goes back where it was when the panel closes', async () => {
    const from = document.createElement('button')
    document.body.append(from)
    from.focus()
    await open()
    expect(document.activeElement).not.toBe(from)
    wrapper.unmount()
    wrapper = null
    expect(document.activeElement).toBe(from)
    from.remove()
  })
})

describe('FamilyPanel: the list', () => {
  it('Enter in the last new row begins the next one, nowhere else', async () => {
    await open()
    const first = await addChild('Ержан')
    await inputOf(rowOf('Абай')).trigger('keydown', { key: 'Enter' })
    expect(rows()).toHaveLength(4)
    await inputOf(first).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(rows()).toHaveLength(5)
    expect(document.activeElement).toBe(inputOf(rows()[4]).element)
    await inputOf(rows()[4]).trigger('keydown', { key: 'Enter' }) // still empty
    await inputOf(first).trigger('keydown', { key: 'Enter' }) // not the last
    expect(rows()).toHaveLength(5)
  })

  it('marks what the author has done, and puts a deleted row back', async () => {
    await open()
    await inputOf(rowOf('Абай')).setValue('Абайхан')
    await rowOf('Рахым').find('input[value="f"]').setValue()
    const fresh = await addChild('Ержан')
    expect([mark(rowOf('Абайхан')).text(), mark(rowOf('Рахым')).text(), mark(fresh).text()]).toEqual(['изменено', 'изменено', 'новый'])
    await byLabel('Удалить: Рахым').trigger('click')
    expect(mark(rowOf('Рахым')).text()).toBe('удалить')
    expect(inputOf(rowOf('Рахым')).element.readOnly).toBe(true)
    expect(wrapper.find('.family__main').text()).toBe('Проверить и отправить · 3')
    await byLabel('Вернуть: Рахым').trigger('click')
    expect(mark(rowOf('Рахым')).text()).toBe('изменено')
  })

  it('deleting and putting back keep the focus on the button', async () => {
    await open()
    byLabel('Удалить: Рахым').element.focus()
    await byLabel('Удалить: Рахым').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(byLabel('Вернуть: Рахым').element)
    await byLabel('Вернуть: Рахым').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(byLabel('Удалить: Рахым').element)
  })

  it('an empty new row just goes, focus stays in the list', async () => {
    await open()
    await button('+ Добавить ребёнка').trigger('click')
    await flushPromises()
    await byLabel('Удалить: без имени').trigger('click')
    await flushPromises()
    expect(rows()).toHaveLength(3)
    expect(document.activeElement).toBe(inputOf(rowOf('Рахым')).element)
  })

  it('the arrows put the list in order and keep the focus on the row', async () => {
    await open()
    expect(byLabel('Выше: Абай').element.disabled).toBe(true)
    await byLabel('Ниже: Абай').trigger('click')
    await byLabel('Ниже: Абай').trigger('click')
    await flushPromises()
    expect(rows().map((r) => inputOf(r).element.value)).toEqual(['Берік', 'Рахым', 'Абай'])
    expect(document.activeElement).toBe(byLabel('Выше: Абай').element)
    expect(wrapper.find('.family__hint').classes()).toContain('is-over')
    await toReview()
    await send()
    expect(api.put.mock.calls[0][1].changes).toEqual([{ op: 'order', parent: { id: 1 }, children: [{ id: 11 }, { id: 12 }, { id: 10 }] }])
  })

  it('somebody with two children is not marked: the row says why and offers the way', async () => {
    await open()
    await byLabel('Удалить: Берік').trigger('click')
    const r = rowOf('Берік')
    expect(mark(r).exists()).toBe(false)
    expect(r.find('[role="alert"]').text()).toBe('Удалить пока нельзя: ниже 2 человека. Сначала решите, куда их записать.')
    expect(button('Перенести всех к…', r)).toBeDefined()
    expect(r.findAll('a').find((a) => a.text() === 'Открыть его семью').attributes('href')).toBe('/tree/11/family')
    expect(wrapper.find('.family__main').element.disabled).toBe(true)
  })

  it('«Перенести всех к…» moves the children of the child and deletes the record; «Вернуть» undoes both', async () => {
    const kids = [person(20, 'Немере', { parent_id: 11 }), person(21, 'Шөбере', { parent_id: 11 })]
    answers['/families/11'] = family({ head: person(11, 'Берік'), children: [...kids, person(30, 'Басқа', { parent_id: 25 })] })
    await open()
    await byLabel('Удалить: Берік').trigger('click')
    await button('Перенести всех к…').trigger('click')
    await moveTo(QUMAR)
    expect(wrapper.find('.move').exists()).toBe(false)
    expect(mark(rowOf('Берік')).text()).toBe('удалить')
    await toReview()
    await send()
    expect(api.put.mock.calls[0][1].changes).toEqual([
      { op: 'delete', id: 11 },
      { op: 'change', id: 20, parent: { id: 70 } },
      { op: 'change', id: 21, parent: { id: 70 } },
    ])
    expect(wrapper.emitted('saved')[0][0].parentIds.sort()).toEqual([1, 11, 70])
    await button('Вернуться к правке').trigger('click')
    await flushPromises()
    await byLabel('Вернуть: Берік').trigger('click')
    expect(wrapper.find('.family__main').element.disabled).toBe(true)
  })

  it('children that could not be loaded: the dialog says so and nobody moves', async () => {
    await open()
    await byLabel('Удалить: Берік').trigger('click')
    await button('Перенести всех к…').trigger('click')
    await moveTo(QUMAR)
    expect(wrapper.find('.move [role="alert"]').text()).toContain('Не удалось загрузить детей')
    await esc()
    expect(wrapper.find('.move').exists()).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('a mother chosen and then a search typed: nobody is chosen any more', async () => {
    await open({ data: withWives() })
    await byLabel('Удалить: Айша').trigger('click')
    await button('Перенести всех к…').trigger('click')
    await button('Бану', wrapper.find('.move')).trigger('click')
    const confirm = wrapper.find('.move__actions .btn-primary')
    expect(confirm.element.disabled).toBe(false)
    await wrapper.find('.move input').setValue('Құм')
    expect(confirm.element.disabled).toBe(true)
    expect(button('Бану', wrapper.find('.move')).attributes('aria-pressed')).toBe('false')
  })

  it('while the children are being read, the search cannot change who is chosen', async () => {
    await open()
    let answer
    api.get.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    await byLabel('Удалить: Берік').trigger('click')
    await button('Перенести всех к…').trigger('click')
    wrapper.findComponent(PersonPicker).vm.$emit('select', QUMAR)
    await flushPromises()
    await wrapper.find('.move__actions .btn-primary').trigger('click')
    expect(wrapper.find('.move input').element.disabled).toBe(true)
    answer({ data: family({ head: person(11, 'Берік'), children: [] }) })
    await flushPromises()
  })

  it('a wife is deleted once her children have another mother; a child put back holds her again', async () => {
    await open({ data: withWives() })
    await byLabel('Удалить: Айша').trigger('click')
    await button('Перенести всех к…').trigger('click')
    await button('Бану', wrapper.find('.move')).trigger('click')
    await wrapper.find('.move__actions .btn-primary').trigger('click')
    await flushPromises()
    expect(mark(rowOf('Айша')).text()).toBe('удалить')
    expect(mark(rowOf('Абай')).text()).toBe('перенесён')
    expect(rowOf('Айша').find('.row__blocked').exists()).toBe(false)
    await byLabel('Вернуть: Айша').trigger('click')
    expect(mark(rowOf('Айша')).exists()).toBe(false)
    expect(mark(rowOf('Абай')).exists()).toBe(false)
    // Deleted together, the child alone comes back.
    await byLabel('Удалить: Абай').trigger('click')
    await byLabel('Удалить: Айша').trigger('click')
    await byLabel('Вернуть: Абай').trigger('click')
    expect(rowOf('Айша').find('.row__blocked').text()).toContain('ниже 1 человек')
    await toReview()
    expect(wrapper.find('.family__title').text()).toBe('Семья: Сақаба')
    expect(api.put).not.toHaveBeenCalled()
  })

  it('«Мать» moves to another wife, marked and sent as a new parent', async () => {
    await open({ data: withWives() })
    const menu = await menuOf('Абай')
    expect(menu.findAll('.row__group .row__item').map((b) => [b.text().replace('✓', ''), b.attributes('aria-pressed')])).toEqual([
      ['Айша', 'true'], ['Бану', 'false'], ['не указана', 'false'],
    ])
    await button('Бану', menu).trigger('click')
    await flushPromises()
    expect(mark(rowOf('Абай')).text()).toBe('перенесён')
    expect(document.activeElement).toBe(byLabel('Ещё: Абай').element)
    await toReview()
    expect(wrapper.find('.change').text()).toContain('мать — Айша')
    expect(wrapper.find('.change').text()).toContain('мать — Бану')
    await send()
    expect(api.put.mock.calls[0][1].changes).toEqual([{ op: 'change', id: 10, parent: { id: 3 } }])
  })

  it('«Перенести к другому отцу»: the row stays, says where it goes, and can come back', async () => {
    await open()
    await button('Перенести к другому отцу', await menuOf('Абай')).trigger('click')
    expect(wrapper.find('.move').attributes('role') ?? wrapper.find('.move__panel').attributes('role')).toBe('dialog')
    await moveTo(QUMAR)
    expect(mark(rowOf('Абай')).text()).toBe('перенесён')
    expect(rowOf('Абай').text()).toContain('Новый отец или мать: Құмар')
    await button('Вернуть на место', await menuOf('Абай')).trigger('click')
    await flushPromises()
    expect(mark(rowOf('Абай')).exists()).toBe(false)
  })

  it('a father the server would refuse is refused in the dialog', async () => {
    await open()
    await button('Перенести к другому отцу', await menuOf('Абай')).trigger('click')
    await moveTo({ ...QUMAR, access: 'private' })
    expect(wrapper.find('.move [role="alert"]').text()).toContain('Сюда перенести нельзя')
    expect(mark(rowOf('Абай')).exists()).toBe(false)
  })

  it('«Видно только мне» of a new row; in a private family the switch is closed', async () => {
    await open()
    await addChild('Айдос')
    let sw = (await menuOf('Айдос')).find('[role="switch"]')
    expect(sw.element.disabled).toBe(false)
    expect((await wrapper.find('.row__switch')).text()).toContain('и модераторам')
    await sw.setValue(true)
    expect(mark(rowOf('Айдос')).text()).toBe('видно только мне')
    expect(wrapper.find('.family__main').text()).toBe('Сохранить · 1')
    wrapper.unmount()
    await open({ data: family({ only_private: true, head: person(1, 'Сақаба', { access: 'private', mine: true }), children: [] }) })
    expect(wrapper.text()).toContain('видят не все')
    await addChild('Айдос')
    sw = (await menuOf('Айдос')).find('[role="switch"]')
    expect([sw.element.checked, sw.element.disabled]).toEqual([true, true])
    await toReview()
    await send()
    expect(api.put.mock.calls[0][1].changes[0]).toMatchObject({ op: 'add', private: true })
  })

  it('a locked row is read only: the author learns only that it is in review, staff get the way to moderation', async () => {
    const data = family({ children: [person(10, 'Абай', { status: 'pending', locked: true, in_request: true })] })
    await open({ data })
    const check = () => {
      const r = rowOf('Абай')
      expect(inputOf(r).element.readOnly).toBe(true)
      expect(r.find('input[type="radio"]').element.disabled).toBe(true)
      expect(byLabel('Удалить: Абай').element.disabled).toBe(true)
      return r
    }
    expect(check().text()).toContain('Запись ещё на проверке')
    expect(rowOf('Абай').text()).not.toContain('заявк')
    wrapper.unmount()
    await open({ data, role: 'staff' })
    expect(check().find('a[href="/moderation"]').exists()).toBe(true)
  })

  it('a declined person: the reason and «Подать снова» are in the menu', async () => {
    await open({ data: family({ children: [person(10, 'Абай', { status: 'rejected', mine: true, owner: true, note: 'Нет источника' })] }) })
    expect(mark(rowOf('Абай')).text()).toBe('не принято')
    const menu = await menuOf('Абай')
    expect(menu.text()).toContain('Причина отказа: Нет источника')
    expect(menu.find('a[href="/person/10/edit"]').exists()).toBe(true)
    await button('Подать снова', menu).trigger('click')
    expect(mark(rowOf('Абай')).text()).toBe('подать снова')
    expect(wrapper.find('.family__main').text()).toBe('Проверить и отправить · 1')
  })

  it('a namesake is a hint: the new one is told, two old ones are only marked', async () => {
    await open({ data: family({ children: [person(10, 'Абай'), person(11, 'Абай')] }) })
    expect(rows().map((r) => mark(r).text())).toEqual(['дубль?', 'дубль?'])
    expect(wrapper.find('.row__hint').exists()).toBe(false)
    const r = await addChild(' абай ')
    expect(r.find('.row__hint').text()).toBe('абай уже есть в этой семье, № 1. Если это другой человек, оставьте.')
    await toReview()
    expect(wrapper.find('.change__note').text()).toBe('абай уже есть в этой семье, № 1')
  })

  it('Esc closes the menu of a row first, then the panel', async () => {
    await open()
    await menuOf('Абай')
    expect(document.activeElement.closest('.row__menu')).not.toBeNull()
    await esc()
    expect(wrapper.find('.row__menu').exists()).toBe(false)
    expect(document.activeElement).toBe(byLabel('Ещё: Абай').element)
    expect(wrapper.emitted('close')).toBeUndefined()
    await esc()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})

describe('FamilyPanel: the open request and a decided one', () => {
  it('?from puts back what was declined and lists what could not be', async () => {
    const before = { name: 'Абай', gender: 'm', kind: 'person', parent_id: 1 }
    answers['/requests/9'] = {
      id: 9,
      status: 'partial',
      items: [
        { id: 1, action: 'change', person_id: 10, before, after: { ...before, name: 'Абайхан' }, result: 'declined' },
        { id: 2, action: 'change', person_id: 12, before: { ...before, name: 'Рахым' }, after: { ...before, name: 'Р' }, result: 'accepted' },
        { id: 3, action: 'delete', person_id: 99, before: { ...before, name: 'Немере', parent_id: 55 }, after: null, result: 'declined' },
      ],
    }
    await open({ path: '/tree/1/family?from=9' })
    expect(rowOf('Абайхан')).toBeDefined()
    expect(rowOf('Рахым')).toBeDefined()
    expect(wrapper.find('[role="note"]').text()).toContain('Немере: удалить')
    expect(wrapper.find('.family__main').text()).toBe('Проверить и отправить · 1')
  })

  it('?from: somebody declined in another family is not to be added again, the link leads there', async () => {
    const state = { name: 'Жиен', gender: 'm', kind: 'person', parent_id: 50, parent_name: 'Ерболат' }
    answers['/requests/9'] = { id: 9, status: 'partial', items: [{ id: 1, action: 'add', person_id: 51, before: null, after: state, result: 'declined' }] }
    await open({ path: '/tree/1/family?from=9' })
    const note = wrapper.find('[role="note"]')
    expect(note.text()).toContain('Жиен')
    expect(note.text()).not.toContain('сделайте заново')
    expect(note.find('a').text()).toBe('Открыть семью: Ерболат')
    expect(note.find('a').attributes('href')).toBe('/tree/50/family?from=9')
  })

  it('?from: a declined deletion in another family of the request is corrected there', async () => {
    const state = { name: 'Нәби', gender: 'm', kind: 'person', parent_id: 50, parent_name: 'Ерболат' }
    answers['/requests/9'] = {
      id: 9,
      status: 'partial',
      items: [{ id: 1, action: 'delete', family_id: 50, family_name: 'Ерболат', person_id: 51, before: state, after: null, result: 'declined' }],
    }
    await open({ path: '/tree/1/family?from=9' })
    const note = wrapper.find('[role="note"]')
    expect(note.text()).not.toContain('сделайте заново')
    expect(note.text()).toContain('Нәби: удалить')
    expect(note.find('a').attributes('href')).toBe('/tree/50/family?from=9')
  })

  it('the head submitted again is not told by his father', async () => {
    await open({ data: family({ head: person(1, 'Ерболат', { parent_id: 90, status: 'rejected', mine: true, owner: true }), children: [] }) })
    await addChild('Жиен')
    await toReview()
    expect(wrapper.findAll('.change').map((c) => c.find('.change__parent').exists())).toEqual([false, false])
  })

  it('a request that cannot be read: the family opens and it is said', async () => {
    await open({ path: '/tree/1/family?from=9' })
    expect(rows()).toHaveLength(3)
    expect(wrapper.find('.family__status').text()).toContain('Не удалось загрузить заявку')
  })

  it('undoing all that waits can be sent: the request goes away', async () => {
    const state = { name: 'Абай', gender: 'm', kind: 'person', parent_id: 1 }
    await open({
      data: family({
        request: { id: 4, source: 'Дед' },
        changes: [{ id: 1, action: 'change', person_id: 10, before: state, after: { ...state, name: 'Абайхан' } }],
      }),
    })
    expect(wrapper.find('.family__main').element.disabled).toBe(true)
    await inputOf(rowOf('Абайхан')).setValue('Абай')
    await toReview()
    expect(wrapper.text()).toContain('Изменений не осталось')
    api.put.mockResolvedValue({ data: { request_id: null, created: {} } })
    await send()
    expect(api.put).toHaveBeenCalledWith('/families/1', { base: 'v1', source: 'Дед', changes: [] }, expect.anything())
  })
})

describe('FamilyPanel: sending', () => {
  it('add, check, send: the exact body and `saved` with the request', async () => {
    await open()
    await addChild(' Ерболат ')
    await inputOf(rowOf('Абай')).setValue('Абайхан')
    await toReview()
    expect(wrapper.find('.family__title').text()).toBe('Проверьте перед отправкой')
    expect(document.activeElement).toBe(wrapper.find('.family__title').element)
    expect(wrapper.find('.review__title').text()).toBe('Уйдёт модератору · 2')
    expect(wrapper.text()).toContain('Ответ придёт в «Мои заявки».')
    expect(wrapper.find('.family__foot a[href="/requests"]').text()).toBe('Мои заявки')
    await wrapper.find('.review__source input').setValue(' Шежіре деда ')
    await send()
    expect(api.put.mock.calls.map(([url, sent]) => [url, sent])).toEqual([['/families/1', {
      base: 'v1',
      source: 'Шежіре деда',
      changes: [
        { op: 'change', id: 10, name: 'Абайхан' },
        { op: 'add', key: 'n1', parent: { id: 1 }, name: 'Ерболат', gender: 'm', kind: 'person', private: false },
      ],
    }]])
    expect(wrapper.emitted('saved')).toEqual([[{ requestId: 7, waits: true, parentIds: [1] }]])
  })

  it('a new one under another father: the list says under whom', async () => {
    await open()
    await addChild('Жиен')
    await button('Перенести к другому отцу', await menuOf('Жиен')).trigger('click')
    await moveTo(QUMAR)
    await toReview()
    expect(wrapper.find('.change').text()).toContain('отец — Құмар')
  })

  it('splits what is saved at once from what a moderator decides', async () => {
    await open({ data: family({ children: [person(10, 'Абай'), person(11, 'Берік', { status: 'pending', mine: true, owner: true, in_request: true })] }) })
    await inputOf(rowOf('Берік')).setValue('Берікбол')
    expect(wrapper.find('.family__main').text()).toBe('Сохранить · 1')
    await byLabel('Удалить: Абай').trigger('click')
    expect(wrapper.find('.family__main').text()).toBe('Проверить и отправить · 2')
    await toReview()
    expect(wrapper.findAll('.review__title').map((h) => h.text())).toEqual(['Уйдёт модератору · 1', 'Сохранится сразу · 1'])
  })

  it('staff save at once: no source, nobody waits', async () => {
    await open({ role: 'staff' })
    await addChild('Ерболат')
    expect(wrapper.find('.family__main').text()).toBe('Сохранить · 1')
    await toReview()
    expect(wrapper.find('.review__source').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Мои заявки')
    expect(wrapper.find('.family__main').text()).toBe('Сохранить')
    api.put.mockResolvedValue({ data: { request_id: null, created: { n1: 100 } } })
    await send()
    expect(api.put.mock.calls[0][1]).toMatchObject({ base: 'v1', source: null })
    expect(wrapper.emitted('saved')[0][0]).toMatchObject({ requestId: null })
  })

  it('a double click sends once', async () => {
    let answer
    api.put.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    await open()
    await addChild('Ерболат')
    await toReview()
    const go = wrapper.find('.family__main').element
    go.click()
    go.click()
    await flushPromises()
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(go.disabled).toBe(true)
    answer({ data: { request_id: 7, created: {} } })
    await flushPromises()
    expect(wrapper.emitted('saved')).toHaveLength(1)
  })

  describe('leaving while it is being sent', () => {
    let answer
    let refuseIt
    const ways = [
      ['×', () => byLabel('Закрыть').trigger('click')],
      ['the scrim', () => wrapper.find('.family__scrim').trigger('click')],
      ['Esc', () => esc()],
    ]
    const start = async () => {
      api.put.mockImplementation(() => new Promise((resolve, reject) => { answer = resolve; refuseIt = reject }))
      await open()
      await addChild('Ерболат')
      await toReview()
      await send()
    }

    it.each(ways)('%s: nothing is offered to be lost, the answer closes the panel', async (_, leave) => {
      await start()
      await leave()
      await flushPromises()
      expect(dialog().exists()).toBe(false)
      expect(wrapper.emitted('close')).toBeUndefined()
      expect(wrapper.find('.family__foot [role="status"]').text()).toBe('Правки отправляются. Панель закроется, когда придёт ответ.')
      answer({ data: { request_id: 7, created: {} } })
      await flushPromises()
      expect(wrapper.emitted('saved')).toHaveLength(1)
      expect(dialog().exists()).toBe(false)
    })

    it('a way out is held: it opens after `saved`', async () => {
      await start()
      const seen = []
      wrapper.vm.confirmLeave().then((ok) => seen.push(ok, wrapper.emitted('saved')?.length))
      await flushPromises()
      expect(seen).toEqual([])
      expect(wrapper.vm.isSending()).toBe(true)
      answer({ data: { request_id: 7, created: {} } })
      await flushPromises()
      expect(seen).toEqual([true, 1])
    })

    it('an error keeps the author here with the message and the rows', async () => {
      await start()
      const held = wrapper.vm.confirmLeave()
      refuseIt({ response: { status: 503 } })
      expect(await held).toBe(false)
      await flushPromises()
      expect(dialog().exists()).toBe(false)
      expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('Сайт сейчас не принимает правки')
      // Nothing is sent any more: the usual question again.
      await esc()
      expect(dialog().exists()).toBe(true)
    })
  })

  describe('no answer', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    const start = async () => {
      await open()
      await addChild('Ерболат')
      await toReview()
      api.put.mockImplementation(() => new Promise(() => {}))
      await send()
    }
    const wait = async () => {
      vi.advanceTimersByTime(60_000)
      await flushPromises()
    }

    it('the family is as before: says that it does not know, the same can be sent again', async () => {
      await start()
      const held = wrapper.vm.confirmLeave()
      await wait()
      expect(await held).toBe(false)
      expect(api.put.mock.calls[0][2].signal.aborted).toBe(true)
      expect(api.get).toHaveBeenCalledTimes(2)
      expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('неизвестно, приняты ли правки. В семье пока ничего не изменилось')
      expect(wrapper.find('.family__main').element.disabled).toBe(false)
      expect(wrapper.emitted('changed')).toBeUndefined()
    })

    it('the family has changed: it is read anew, the saved one is marked, the tree is told', async () => {
      await start()
      answers['/families/1'] = family({ version: 'v2', children: [...family().children, person(13, 'Ерболат', { status: 'pending', mine: true, owner: true })] })
      await wait()
      expect(wrapper.find('.family__status').text()).toContain('неизвестно, приняты ли правки. Семья загружена заново')
      expect(mark(rows().at(-1)).text()).toBe('дубль?')
      expect(wrapper.emitted('changed')).toEqual([[{ parentIds: [1] }]])
    })

    it('the family does not come either: nobody is held for ever', async () => {
      await start()
      api.get.mockImplementation(() => new Promise(() => {}))
      await wait()
      await wait()
      expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('Загрузить семью заново не удалось')
      expect(wrapper.find('.family__main').element.disabled).toBe(false)
    })

    it('no access any more: still nobody knows whether it was saved', async () => {
      await start()
      answers['/families/1'] = Object.assign(new Error(), { response: { status: 403 } })
      await wait()
      const said = wrapper.find('.family__foot [role="alert"]').text()
      expect(said).toContain('неизвестно, приняты ли правки')
      expect(said).not.toContain('не сохранены')
    })

    it('a question asked by × is not the business of the router', async () => {
      await open()
      await addChild('Ерболат')
      await byLabel('Закрыть').trigger('click')
      wrapper.vm.dropHeld()
      await flushPromises()
      expect(dialog().exists()).toBe(true)
      expect(wrapper.emitted('close')).toBeUndefined()
    })

    describe('a new person under a father outside this family', () => {
      const box = () => wrapper.find('.family__unsure')
      const startAway = async () => {
        await open()
        await addChild('Ерболат')
        await button('Перенести к другому отцу', await menuOf('Ерболат')).trigger('click')
        await moveTo(QUMAR)
        await toReview()
        api.put.mockImplementationOnce(() => new Promise(() => {}))
        await send()
        await wait()
      }

      it('the version says nothing of him: names him and the father, in both steps, until a save goes through', async () => {
        await startAway()
        expect(wrapper.text()).not.toContain('ничего не изменилось')
        expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('неизвестно, приняты ли правки. Сначала проверьте')
        expect(box().text()).toContain('Ерболат')
        expect(box().find('a').text()).toBe('Открыть семью: Құмар')
        expect(box().find('a').attributes('href')).toBe('/tree/70/family')
        expect(wrapper.emitted('changed')).toEqual([[{ parentIds: [70] }]])
        await button('Вернуться к правке').trigger('click')
        await flushPromises()
        expect(box().text()).toContain('Ерболат')
        // Not in the draft any more, but it may have been saved.
        await byLabel('Удалить: Ерболат').trigger('click')
        await inputOf(rowOf('Абай')).setValue('Абайхан')
        await toReview()
        api.put.mockImplementationOnce(() => refuse(500, {}))
        await send()
        expect(box().text()).toContain('Ерболат')
        await send()
        expect(wrapper.emitted('saved')).toHaveLength(1)
        expect(box().exists()).toBe(false)
      })

      it('the family has changed as well: the notice stays over the new one', async () => {
        await open()
        await addChild('Ерболат')
        await button('Перенести к другому отцу', await menuOf('Ерболат')).trigger('click')
        await moveTo(QUMAR)
        await inputOf(rowOf('Абай')).setValue('Абайхан')
        await toReview()
        answers['/families/1'] = family({ version: 'v2', children: [person(10, 'Абайхан'), ...family().children.slice(1)] })
        api.put.mockImplementationOnce(() => new Promise(() => {}))
        await send()
        await wait()
        expect(wrapper.find('.family__status').text()).toContain('Семья загружена заново')
        expect(box().text()).toContain('Ерболат')
        await toReview()
        expect(box().text()).toContain('Ерболат')
        expect(box().find('a').attributes('href')).toBe('/tree/70/family')
      })

      it('nothing can be read: no promise that sending again is safe', async () => {
        await open()
        await addChild('Ерболат')
        await button('Перенести к другому отцу', await menuOf('Ерболат')).trigger('click')
        await moveTo(QUMAR)
        await toReview()
        answers['/families/1'] = new Error('Network Error')
        api.put.mockImplementationOnce(() => new Promise(() => {}))
        await send()
        await wait()
        expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('Сначала проверьте')
        expect(box().text()).toContain('Ерболат')
      })

      it('a connection lost on the way is no better', async () => {
        await open()
        await addChild('Ерболат')
        await button('Перенести к другому отцу', await menuOf('Ерболат')).trigger('click')
        await moveTo(QUMAR)
        await toReview()
        api.put.mockImplementationOnce(() => refuse())
        await send()
        expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('Нет связи с сайтом')
        expect(box().text()).toContain('Ерболат')
      })
    })

    it('a new wife who is there by now is named, for wives have no «дубль?»', async () => {
      await open()
      await button('+ Добавить жену').trigger('click')
      await flushPromises()
      await inputOf(rows()[0]).setValue('Айша')
      await toReview()
      answers['/families/1'] = family({ version: 'v2', wives: [wife(2, 'Айша', { status: 'pending', mine: true, owner: true })] })
      api.put.mockImplementationOnce(() => new Promise(() => {}))
      await send()
      await wait()
      const box = wrapper.find('.family__unsure')
      expect(box.text()).toContain('Жена с таким именем уже есть в семье: Айша')
      await wrapper.findAll('[aria-label="Удалить: Айша"]').at(-1).trigger('click')
      await flushPromises()
      expect(wrapper.find('.family__unsure').exists()).toBe(false)
    })

    it.each([502, 504])('a %s of the proxy is no answer either', async (status) => {
      await open()
      await addChild('Ерболат')
      await toReview()
      api.put.mockImplementationOnce(() => refuse(status, {}))
      await send()
      expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('неизвестно, приняты ли правки')
    })
  })

  it('a failed send gives the focus back to the button', async () => {
    await open()
    await addChild('Ерболат')
    await toReview()
    let fail
    api.put.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
    wrapper.find('.family__main').element.focus()
    await send()
    document.activeElement.blur() // browsers do it to a button that is disabled
    expect(document.activeElement).toBe(document.body)
    fail({ response: { status: 500 } })
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.find('.family__main').element)
  })

  it.each([
    ['network', undefined, 'Нет связи с сайтом'],
    ['401', 401, 'Вы вышли из аккаунта'],
    ['503', 503, 'Сайт сейчас не принимает правки'],
    ['500', 500, 'Не удалось сохранить'],
    ['413', 413, 'Слишком много изменений'],
  ])('%s: a message, the rows stay, the button works again', async (_, status, text) => {
    await open()
    await addChild('Ерболат')
    await toReview()
    api.put.mockImplementationOnce(() => refuse(status, {}))
    await send()
    expect(wrapper.find('.family__foot [role="alert"]').text()).toContain(text)
    expect(wrapper.find('.family__foot a[target="_blank"]').exists()).toBe(status === 401)
    expect(wrapper.find('.family__main').element.disabled).toBe(false)
    await button('Вернуться к правке').trigger('click')
    await flushPromises()
    expect(rowOf('Ерболат')).toBeDefined()
    await toReview()
    await send()
    expect(wrapper.emitted('saved')).toHaveLength(1)
  })

  it('a 400 about a row: back to the list, the fault at the row, focus in it', async () => {
    await open()
    await addChild('Ерболат')
    await toReview()
    api.put.mockImplementationOnce(() => refuse(400, { error: 'private_only', ref: { key: 'n1' } }))
    await send()
    const input = inputOf(rowOf('Ерболат'))
    expect(document.activeElement).toBe(input.element)
    expect(input.attributes('aria-invalid')).toBe('true')
    const said = input.attributes('aria-describedby').split(' ').map((id) => document.getElementById(id).textContent).join(' ')
    expect(said).toContain('видят не все')
    await input.setValue('Ерболат 2')
    expect(input.attributes('aria-invalid')).toBeUndefined()
  })

  it('a 400 about somebody without a row: above the list by name, the change can be dropped', async () => {
    const state = { name: 'Немере', gender: 'm', kind: 'person', parent_id: 55 }
    await open({
      data: family({ request: { id: 4 }, changes: [{ id: 1, action: 'change', person_id: 20, before: state, after: { ...state, parent_id: 1 } }] }),
    })
    await addChild('Ерболат')
    await toReview()
    api.put.mockImplementationOnce(() => refuse(400, { error: 'parent_is_descendant', ref: { id: 20 } }))
    await send()
    expect(wrapper.find('.family__note--error').text()).toContain('Немере: Новый отец сам ниже')
    await button('Убрать эту правку').trigger('click')
    expect(wrapper.find('.family__note--error').exists()).toBe(false)
    await toReview()
    await send()
    expect(api.put.mock.calls[1][1].changes.map((c) => c.op)).toEqual(['add'])
  })

  it('a 400 about the head, and one nobody knows', async () => {
    await open()
    await addChild('Ерболат')
    await toReview()
    api.put.mockImplementationOnce(() => refuse(400, { error: 'locked', ref: { id: 1 } }))
    await send()
    expect(wrapper.find('.family__note--error').text()).toBe('Сақаба: Запись на проверке, изменить её сейчас нельзя.')
    await toReview()
    api.put.mockImplementationOnce(() => refuse(400, { error: 'something new' }))
    await send()
    expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('Не удалось сохранить')
  })

  it('a name that is missing or too long does not leave the list', async () => {
    await open()
    await inputOf(rowOf('Абай')).setValue(' ')
    await toReview()
    expect(wrapper.find('.family__title').text()).toBe('Семья: Сақаба')
    expect(rows()[0].find('.row__hint--error').text()).toBe('Введите имя.')
    expect(document.activeElement).toBe(inputOf(rows()[0]).element)
    await inputOf(rows()[0]).setValue('ә'.repeat(256))
    await toReview()
    expect(rows()[0].find('.row__hint--error').text()).toContain('не больше 255')
  })

  it('a source that is too long is said at the field', async () => {
    await open()
    await addChild('Ерболат')
    await toReview()
    const input = wrapper.find('.review__source input')
    await input.setValue('ә'.repeat(501))
    await send()
    expect(api.put).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input.element)
    expect(document.getElementById(input.attributes('aria-describedby')).textContent).toContain('сейчас 501')
  })

  it('a 409: the family is read anew, the edits stay, the saved namesake is marked', async () => {
    await open()
    await addChild('Ерболат')
    await inputOf(rowOf('Абай')).setValue('Абайхан')
    await inputOf(rowOf('Рахым')).setValue('Рахымжан')
    await toReview()
    api.put.mockImplementationOnce(() => refuse(409, { error: 'family changed' }))
    answers['/families/1'] = family({
      version: 'v2',
      children: [person(10, 'Абайтас'), person(11, 'Берік', { children_count: 2 }), person(13, 'Ерболат', { status: 'pending', mine: true, owner: true })],
    })
    await send()
    expect(wrapper.find('.family__status').text()).toContain('Семья изменилась, пока вы правили. Ваши правки на месте, проверьте отмеченные строки.')
    expect(wrapper.find('.family__status').text()).toContain('Рахым')
    expect(rowOf('Абайхан').text()).toContain('Здесь что-то изменилось')
    expect(rows().filter((r) => inputOf(r).element.value === 'Ерболат').map((r) => r.text().includes('уже есть в этой семье'))).toEqual([true, true])
    expect(mark(rows().at(-1)).text()).toBe('дубль?')
    await toReview()
    await send()
    expect(api.put.mock.calls[1][1]).toMatchObject({ base: 'v2' })
  })

  it('a 409 and the family cannot be read: the edits stay', async () => {
    await open()
    await addChild('Ерболат')
    await toReview()
    api.put.mockImplementationOnce(() => refuse(409, {}))
    answers['/families/1'] = new Error('Network Error')
    await send()
    expect(wrapper.find('.family__foot [role="alert"]').text()).toContain('загрузить её заново не удалось')
    await button('Вернуться к правке').trigger('click')
    await flushPromises()
    expect(rowOf('Ерболат')).toBeDefined()
  })
})

describe('FamilyPanel: leaving', () => {
  it('without edits it closes at once, an empty new row is none', async () => {
    await open()
    await button('+ Добавить ребёнка').trigger('click')
    await byLabel('Закрыть').trigger('click')
    await flushPromises()
    expect(dialog().exists()).toBe(false)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('with edits it asks; «Отмена» keeps them', async () => {
    await open()
    await addChild('Ерболат')
    await esc()
    expect(dialog().text()).toContain('Закрыть без сохранения?')
    await button('Отмена', dialog()).trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(rowOf('Ерболат')).toBeDefined()
    await byLabel('Закрыть').trigger('click')
    await flushPromises()
    await button('Закрыть', dialog()).trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    // Already agreed: the guard of the page does not ask again.
    expect(await wrapper.vm.confirmLeave()).toBe(true)
  })

  it('closing the tab with edits warns, without them it does not', async () => {
    await open()
    const leave = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(leave()).toBe(false)
    await addChild('Ерболат')
    expect(leave()).toBe(true)
    wrapper.unmount()
    wrapper = null
    expect(leave()).toBe(false)
  })
})

describe('FamilyPanel on a phone', () => {
  const matchMedia = window.matchMedia
  beforeEach(() => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  })
  afterEach(() => {
    window.matchMedia = matchMedia
  })

  it('the arrows and «Удалить» are in «⋯», the menu stays open while a row is moved', async () => {
    await open()
    expect(wrapper.find('.family__sub').text()).toBe('3 колено · 3 ребёнка')
    expect(byLabel('Ниже: Абай').exists()).toBe(false)
    const menu = await menuOf('Абай')
    await button('Ниже', menu).trigger('click')
    await button('Ниже', rowOf('Абай')).trigger('click')
    expect(rows().map((r) => inputOf(r).element.value)).toEqual(['Берік', 'Рахым', 'Абай'])
    await button('Удалить', rowOf('Абай')).trigger('click')
    expect(mark(rowOf('Абай')).text()).toBe('удалить')
    await button('Вернуть', await menuOf('Абай')).trigger('click')
    expect(mark(rowOf('Абай')).exists()).toBe(false)
    expect(button('+ Ребёнок')).toBeDefined()
  })
})
