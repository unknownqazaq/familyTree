/**
 * «Мои заявки»: the lines of a request, its store and the page with a mocked API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({ default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

import api from '../api'
import i18n from '../i18n'
import { routes } from '../router'
import { useAuthStore } from '../stores/auth'
import { useRequestsStore } from '../stores/requests'
import { useTreeStore } from '../stores/tree'
import { useUiStore } from '../stores/ui'
import { byFamily, familiesToCorrect, newPeople, requestLines, requestStatus, sentAt } from '../utils/requests'
import { buildDraft } from '../utils/family'
import ChangeLine from '../components/requests/ChangeLine.vue'
import AppDrawer from '../components/shell/AppDrawer.vue'
import MyRequestsView from '../views/MyRequestsView.vue'

const { t } = i18n.global
const HEAD = { parent_id: 1, parent_name: 'Сақаба' }
const state = (name, extra = {}) => ({ name, gender: 'm', kind: 'person', ...HEAD, sort_order: null, status: '', note: null, ...extra })
let nextItem = 100
const item = (action, person, before, after, extra = {}) => ({
  id: nextItem++, action, family_id: 1, family_name: 'Сақаба', person_id: person, before, after, result: null, ...extra,
})
const add = (person, name, extra = {}, rest = {}) => item('add', person, null, state(name, extra), rest)
const request = (id, extra = {}) => ({
  id, family_id: 1, family_name: 'Сақаба', source: null, status: 'open', note: null,
  created_at: '2026-12-18T09:20:00Z', updated_at: '2026-12-18T09:20:00Z', decided_at: null, seen: true, items: [], ...extra,
})

const accepted = { result: 'accepted' }
const declined = { result: 'declined' }
const OPEN = () => request(4, {
  items: [
    add(50, 'Ерболат'), add(51, 'Рахым'),
    item('change', 12, state('Зейнолла'), state('Зейнолда')),
    item('delete', 13, state('Бабышан'), null),
  ],
})
const PARTIAL = () => request(3, {
  family_id: 2, family_name: 'Қасен', status: 'partial', seen: false, note: 'Ержан уже записан сыном Марата.',
  items: ['Серік', 'Марат', 'Ержан'].map((name, i) =>
    add(60 + i, name, { parent_id: 2, parent_name: 'Қасен' }, { family_id: 2, family_name: 'Қасен', result: i < 2 ? 'accepted' : 'declined' })),
})
const ACCEPTED = () => request(2, { family_name: 'Құмар', status: 'accepted', items: [add(70, 'Айгүл', { gender: 'f' }, accepted)] })

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'ru'
  for (const f of Object.values(api)) f.mockReset()
})

describe('requestLines', () => {
  const lines = (r) => requestLines(t, r)
  const short = (r) => lines(r).map((l) => [l.action, l.name, l.result])

  it('gives every change as a Line', () => {
    expect(short(OPEN())).toEqual([['add', 'Ерболат', null], ['add', 'Рахым', null], ['change', 'Зейнолла', null], ['delete', 'Бабышан', null]])
    const [line, , change, gone] = lines(OPEN())
    expect(line).toMatchObject({ was: null, now: { name: 'Ерболат', gender: 'm', kind: 'person', parentName: 'Сақаба', ofHead: true }, notes: [] })
    expect(change).toMatchObject({ was: { name: 'Зейнолла' }, now: { name: 'Зейнолда' } })
    expect(gone).toMatchObject({ was: { name: 'Бабышан' }, now: null })
  })

  it('knows a move, also when an id is not given any more', () => {
    const move = (before, after) => lines(request(1, { items: [item('change', 12, state('Абай', before), state('Абай', after))] }))[0]
    expect(move({}, { parent_id: 70, parent_name: 'Құмар' })).toMatchObject({ action: 'move', was: { parentName: 'Сақаба' }, now: { parentName: 'Құмар', ofHead: false } })
    expect(move({}, { parent_id: null, parent_name: 'Құмар' }).action).toBe('move')
    expect(move({ parent_id: null, parent_name: 'Қасен' }, { parent_id: null, parent_name: 'Құмар' }).action).toBe('move')
    expect(move({ parent_id: null }, { parent_id: null, gender: 'f' }).action).toBe('change')
  })

  it('a record submitted again says so, with what was changed in it', () => {
    const again = (after) => lines(request(1, { items: [item('readd', 12, state('Абай', { status: 'rejected' }), state('Абай', after))] }))[0]
    expect(again({}).action).toBe('resubmit')
    expect(again({ name: 'Абайхан' }).action).toBe('change')
    expect(again({ parent_id: 70, parent_name: 'Құмар' }).action).toBe('move')
    expect(again({}).notes).toEqual(['Раньше эту запись не приняли.'])
  })

  it('a father who is not given any more is no move; two hidden ones of one name are', () => {
    const line = (action, before, after) => lines(request(1, { items: [item(action, 12, state('Абай', before), state('Абай', after))] }))[0].action
    expect(line('readd', {}, { parent_id: null, parent_name: null })).toBe('resubmit')
    expect(line('readd', {}, { parent_id: null, parent_name: null, name: 'Абайхан' })).toBe('change')
    expect(line('readd', { parent_id: null }, { parent_id: null })).toBe('resubmit')
    expect(line('change', { parent_id: null }, { parent_id: null })).toBe('move')
  })

  it('a line about the head of the family says so', () => {
    const r = request(1, { items: [item('readd', 1, state('Сақаба', { parent_id: 9, parent_name: 'Сеңге' }), state('Сақаба', { parent_id: 9, parent_name: 'Сеңге' })), add(50, 'Ерболат')] })
    expect(lines(r).map((l) => !!l.isHead)).toEqual([true, false])
  })

  it('knows a mother who is in the request herself', () => {
    const [, child, other] = lines(request(1, {
      items: [
        add(50, 'Айша', { kind: 'wife', gender: 'f' }),
        add(51, 'Жиен', { parent_id: 50, parent_name: 'Айша' }),
        add(52, 'Дос', { parent_id: 33, parent_name: 'Бану' }),
      ],
    }))
    expect(child.now).toMatchObject({ parentName: 'Айша', parentKind: 'wife', ofHead: false })
    expect(other.now).toMatchObject({ parentName: 'Бану', parentKind: undefined, ofHead: false })
  })

  it('the server tells a father from a mother; a daughter with children is one too', () => {
    const kindOf = (extra) => lines(request(1, { items: [add(52, 'Дос', { parent_id: 33, parent_name: 'Бану', ...extra })] }))[0].now.parentKind
    expect(kindOf({ parent_kind: 'wife', parent_gender: 'f' })).toBe('wife')
    expect(kindOf({ parent_kind: 'person', parent_gender: 'f' })).toBe('wife')
    expect(kindOf({ parent_kind: 'person', parent_gender: 'm' })).toBe('person')
    expect(kindOf({})).toBeUndefined()
  })

  it('a family that cannot be opened: its head is told by the name', () => {
    const hidden = (name) => lines(request(1, { family_id: null, items: [add(50, 'Жиен', { parent_id: null, parent_name: name }, { family_id: null })] }))[0].now.ofHead
    expect([hidden('Сақаба'), hidden('Құмар')]).toEqual([true, false])
    // The family is seen and the father is not: a namesake of the head.
    expect(lines(request(1, { items: [add(50, 'Жиен', { parent_id: null })] }))[0].now.ofHead).toBe(false)
  })

  it('an order names whose children it is about and only the new order', () => {
    const order = (names) => ({ order: names.map((name, i) => ({ id: i, name })) })
    const r = request(1, { items: [item('order', 5, state('Айша', order(['Я', 'Ә'])), state('Айша', order(['Ә', 'Я'])))] })
    expect(lines(r)[0]).toMatchObject({ action: 'order', name: 'Айша', was: null, now: { order: ['Ә', 'Я'] } })
  })

  it('new and to be deleted in one request: one line about what will happen', () => {
    const both = (one, two) => request(1, { items: [add(50, 'Ерболат', {}, { result: one }), item('delete', 50, state('Ерболат'), null, { result: two })] })
    const [line] = lines(both(null, null))
    expect(short(both(null, null))).toEqual([['delete', 'Ерболат', null]])
    expect(line.notes).toEqual(['Новая запись из этой же заявки.'])
    expect(line.itemIds).toHaveLength(2)
    expect(short(both('accepted', 'accepted'))).toEqual([['delete', 'Ерболат', 'accepted']])
    expect(short(both('declined', 'accepted'))).toEqual([['delete', 'Ерболат', 'accepted']])
    expect(short(both('accepted', 'declined'))).toEqual([['add', 'Ерболат', 'accepted'], ['delete', 'Ерболат', 'declined']])
    expect(short(both('declined', 'declined'))).toEqual([['add', 'Ерболат', 'declined']])
  })

  it('new and deleted, and gone by now: still one line', () => {
    const both = [add(null, 'Ерболат', {}, accepted), item('delete', null, state('Ерболат'), null, accepted), item('delete', null, state('Рахым'), null, accepted)]
    expect(short(request(1, { items: both }))).toEqual([['delete', 'Ерболат', 'accepted'], ['delete', 'Рахым', 'accepted']])
  })

  it('is grouped by families in the order they were asked for', () => {
    const r = request(1, { items: [add(50, 'Ерболат'), add(51, 'Жиен', { parent_id: 50 }, { family_id: 50, family_name: 'Ерболат' }), add(52, 'Рахым')] })
    expect(byFamily(lines(r)).map((g) => [g.name, g.lines.map((l) => l.name)])).toEqual([['Сақаба', ['Ерболат', 'Рахым']], ['Ерболат', ['Жиен']]])
  })

  describe('familiesToCorrect', () => {
    const member = (id, name, extra = {}) => ({
      id, name, alt_name: null, parent_id: 1, kind: 'person', gender: 'm', sort_order: null, access: 'public', status: 'published',
      children_count: 0, mine: false, owner: false, locked: false, in_request: false, was_public: false, note: null, ...extra,
    })
    const familyOf = (head, children, wives = []) =>
      ({ head, wives, children, generation: 3, path: [], only_private: false, can_edit_head: false, request: null, changes: [], version: 'v1' })
    const rejected = { status: 'rejected', mine: true, owner: true }
    const ids = (r) => familiesToCorrect(lines(r)).map((f) => [f.id, f.name])

    it('the son of somebody accepted is corrected in the family of his father', () => {
      const viaRoot = { family_id: 1, family_name: 'Сақаба' }
      const viaFather = { family_id: 50, family_name: 'Ерболат' }
      const son = { parent_id: 50, parent_name: 'Ерболат' }
      for (const family of [viaRoot, viaFather]) {
        const r = request(3, { status: 'partial', items: [add(50, 'Ерболат', {}, accepted), add(51, 'Жиен', son, { ...family, ...declined })] })
        expect(ids(r)).toEqual([[50, 'Ерболат']])
        // The panel of that family really puts him back, that of the root does not.
        const draft = buildDraft(familyOf(member(50, 'Ерболат'), [member(51, 'Жиен', { parent_id: 50, ...rejected })]), { declined: r.items })
        expect([draft.rows[0].resubmit, draft.skipped]).toEqual([true, []])
        expect(buildDraft(familyOf(member(1, 'Сақаба'), [member(50, 'Ерболат')]), { declined: r.items }).skipped).toEqual([
          { name: 'Жиен', action: 'add', parent: { id: 50, name: 'Ерболат' } },
        ])
      }
    })

    it('one for each family with something declined, in the order of the request', () => {
      const r = request(3, {
        status: 'partial',
        items: [
          add(50, 'Ерболат', {}, accepted),
          item('change', 12, state('Абай'), state('Абайхан'), declined),
          add(51, 'Жиен', { parent_id: 50, parent_name: 'Ерболат' }, declined),
          add(52, 'Дос', {}, declined),
        ],
      })
      expect(ids(r)).toEqual([[1, 'Сақаба'], [50, 'Ерболат']])
    })

    it('a new wife has no family of her own: that of her husband', () => {
      const bride = add(60, 'Айша', { kind: 'wife', gender: 'f' }, declined)
      const child = add(61, 'Бала', { parent_id: 60, parent_name: 'Айша' }, declined)
      expect(ids(request(3, { status: 'declined', items: [bride, child] }))).toEqual([[1, 'Сақаба']])
      const far = { parent_id: 50, parent_name: 'Ерболат' }
      expect(ids(request(3, { status: 'partial', items: [add(60, 'Айша', { kind: 'wife', gender: 'f', ...far }, accepted), child] }))).toEqual([[50, 'Ерболат']])
      // Not in the request: most often a wife of this family.
      expect(ids(request(3, { status: 'declined', items: [add(61, 'Бала', { parent_id: 2, parent_name: 'Бану' }, declined)] }))).toEqual([[1, 'Сақаба']])
    })

    it('a man outside the request: his own family at once, for a mother that of the request', () => {
      const under = (extra) => ids(request(3, { status: 'declined', items: [add(61, 'Бала', { parent_id: 70, parent_name: 'Құмар', ...extra }, declined)] }))
      expect(under({ parent_kind: 'person', parent_gender: 'm' })).toEqual([[70, 'Құмар']])
      expect(under({ parent_kind: 'wife', parent_gender: 'f' })).toEqual([[1, 'Сақаба']])
      expect(under({})).toEqual([[1, 'Сақаба']])
    })

    it('a head who was declined is corrected together with his children', () => {
      const father = { parent_id: 9, parent_name: 'Сеңге' }
      const r = request(3, { status: 'declined', items: [item('readd', 1, state('Сақаба', father), state('Сақаба', father), declined), add(50, 'Ерболат', {}, declined)] })
      expect(ids(r)).toEqual([[1, 'Сақаба']])
      const draft = buildDraft(familyOf(member(1, 'Сақаба', { parent_id: 9, ...rejected }), [member(50, 'Ерболат', rejected)]), { declined: r.items })
      expect([draft.head.resubmit, draft.rows[0].resubmit, draft.skipped]).toEqual([true, true, []])
    })

    it('none where nothing can be opened', () => {
      const gone = { parent_id: null, parent_name: 'Ерболат' }
      expect(ids(request(3, { status: 'declined', items: [add(51, 'Жиен', gone, { family_id: null, ...declined })] }))).toEqual([])
      expect(ids(request(3, { status: 'declined', items: [add(51, 'Жиен', gone, declined)] }))).toEqual([])
      expect(ids(request(3, { status: 'declined', family_id: null, items: [item('change', 12, state('А'), state('Ә'), { family_id: null, ...declined })] }))).toEqual([])
    })
  })

  it('names the new people who go with the request', () => {
    const r = request(1, { items: [add(50, 'Ерболат'), add(null, 'Жоқ'), item('readd', 12, state('Абай'), state('Абай'))] })
    expect(newPeople(r)).toEqual(['Ерболат'])
  })
})

describe('requestStatus and sentAt', () => {
  it('says it in words, with a tone', () => {
    expect([OPEN(), PARTIAL(), ACCEPTED(), request(1, { status: 'declined' })].map((r) => requestStatus(t, r))).toEqual([
      { text: 'На проверке', tone: 'edit' },
      { text: 'Принято частично: 2 из 3', tone: 'add' },
      { text: 'Принято', tone: 'add' },
      { text: 'Отклонено', tone: 'delete' },
    ])
  })

  it('the time for today, else the day, the year when it is another one', () => {
    const now = new Date(2026, 11, 20, 18, 0)
    const said = (...date) => sentAt(t, 'ru', new Date(...date).toISOString(), now)
    expect(said(2026, 11, 20, 14, 20)).toBe('Отправлено сегодня, 14:20')
    expect(said(2026, 11, 18, 14, 20)).toBe('Отправлено 18 декабря')
    expect(said(2025, 11, 20, 14, 20)).toBe('Отправлено 20 декабря 2025 г.')
    expect(sentAt(t, 'ru', undefined, now)).toBe('')
    // Chromium has no Kazakh months: Intl gives «M12 18» there.
    i18n.global.locale.value = 'kk'
    expect(sentAt(t, 'kk', new Date(2026, 11, 18).toISOString(), now)).toBe('18 желтоқсан жіберілді')
    expect(sentAt(t, 'kk', new Date(2025, 0, 2).toISOString(), now)).toBe('2025 жылғы 2 қаңтар жіберілді')
  })
})

describe('ChangeLine', () => {
  /** The text with a space between the elements, as it is seen. */
  const text = (line) => {
    const w = mount(ChangeLine, { props: { line: { notes: [], ...line } }, global: { plugins: [i18n] } })
    return w.html().replace(/<!--.*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  const at = (parentName, parentKind, ofHead = false) => ({ gender: 'm', kind: 'person', parentName, parentKind, ofHead })

  it('names the father or the mother of a new one unless it is the head', () => {
    const added = (now) => text({ action: 'add', was: null, now: { name: 'Жиен', ...now } })
    expect(added(at('Сақаба', 'person', true))).toBe('Добавить Жиен, сын')
    expect(added(at('Берік', 'person'))).toBe('Добавить Жиен, сын отец — Берік')
    expect(added(at('Айша', 'wife'))).toBe('Добавить Жиен, сын мать — Айша')
    expect(added(at('Айша'))).toBe('Добавить Жиен, сын родитель — Айша')
    expect(added({ ...at('Берік', 'person'), kind: 'wife', gender: 'f' })).toBe('Добавить Жиен, жена муж — Берік')
    expect(added(at(null))).toBe('Добавить Жиен, сын')
  })

  it('the head is named by the title: their father is left out', () => {
    expect(text({ action: 'resubmit', isHead: true, was: null, now: { name: 'Ерболат', ...at('Сақаба') } })).toBe('Подать снова Ерболат, сын')
    expect(text({ action: 'resubmit', was: null, now: { name: 'Ерболат', ...at('Сақаба') } })).toBe('Подать снова Ерболат, сын родитель — Сақаба')
  })

  it('several differences: all are named and shown', () => {
    const was = { name: 'Абай', ...at('Сақаба', 'person', true) }
    const now = { name: 'Абайхан', ...at('Құмар') }
    expect(text({ action: 'move', was, now })).toBe('Переименовать · Перенести Абай → Абайхан отец — Сақаба → Құмар')
    expect(text({ action: 'move', was, now: { ...now, gender: 'f' } })).toBe('Изменить · Перенести Абай, сын → Абайхан, дочь отец — Сақаба → Құмар')
    expect(text({ action: 'move', was, now: { ...now, name: 'Абай' } })).toBe('Перенести Абай, сын отец — Сақаба → Құмар')
    expect(text({ action: 'change', was, now: { ...was, name: 'Абайхан' } })).toBe('Переименовать Абай → Абайхан')
  })

  it('an order without the old one gives one list', () => {
    expect(text({ action: 'order', name: 'Айша', was: null, now: { order: ['Ә', 'Я'] } })).toBe('Порядок детей Айша Новый порядок: Ә, Я')
    expect(text({ action: 'order', name: 'Айша', was: null, now: { order: [] } })).toBe('Порядок детей Айша')
  })
})

describe('useRequestsStore', () => {
  const signIn = (token = 'x') => { useAuthStore().token = token }

  it('asks only for a signed-in user, keeps the number on a failure', async () => {
    const store = useRequestsStore()
    api.get.mockResolvedValue({ data: { count: 2 } })
    await store.loadUnseen()
    expect(api.get).not.toHaveBeenCalled()
    signIn()
    await store.loadUnseen()
    expect(api.get).toHaveBeenCalledWith('/requests/unseen')
    expect(store.unseen).toBe(2)
    api.get.mockRejectedValue(new Error('offline'))
    await store.loadUnseen()
    expect(store.unseen).toBe(2)
  })

  it('another account starts from nothing and a late answer is dropped', async () => {
    signIn()
    const store = useRequestsStore()
    store.unseen = 3
    let answer
    api.get.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const late = store.loadUnseen()
    signIn('y')
    expect(store.unseen).toBe(0)
    answer({ data: { count: 5 } })
    await late
    expect(store.unseen).toBe(0)
  })

  it('seen: the number goes once the server knows, and an older count does not bring it back', async () => {
    signIn()
    const store = useRequestsStore()
    store.unseen = 3
    api.put.mockRejectedValueOnce(new Error('offline'))
    await store.markSeen()
    expect(store.unseen).toBe(3)
    let count
    api.get.mockImplementation(() => new Promise((resolve) => { count = resolve }))
    api.put.mockResolvedValue({ data: {} })
    const late = store.loadUnseen()
    await store.markSeen()
    expect(api.put).toHaveBeenLastCalledWith('/requests/seen')
    expect(store.unseen).toBe(0)
    count({ data: { count: 3 } })
    await late
    expect(store.unseen).toBe(0)
  })

  it('a late «seen» of the former account leaves the number of the new one', async () => {
    signIn()
    const store = useRequestsStore()
    let done
    api.put.mockImplementation(() => new Promise((resolve) => { done = resolve }))
    const late = store.markSeen()
    signIn('y')
    store.unseen = 4
    done({ data: {} })
    await late
    expect(store.unseen).toBe(4)
  })
})

const Blank = { template: '<div />' }
const newRouter = () => createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/requests', name: 'my-requests', component: Blank },
    { path: '/tree/:id', name: 'tree-person', component: Blank },
    { path: '/tree/:id/family', name: 'tree-family', component: Blank },
    { path: '/:x(.*)*', component: Blank },
  ],
})

describe('the menu', () => {
  it('shows the number of new answers to whoever is signed in', async () => {
    useAuthStore().token = 'x'
    useAuthStore().user = { id: 5, role: 'user' }
    api.get.mockResolvedValue({ data: { count: 2 } })
    const wrapper = mount(AppDrawer, { global: { plugins: [i18n, newRouter()], stubs: { teleport: true } } })
    useUiStore().drawerOpen = true
    await flushPromises()
    expect(api.get.mock.calls).toEqual([['/requests/unseen']])
    expect(wrapper.find('a[href="/requests"]').text().replace(/\s+/g, ' ')).toBe('Мои заявки 2')
    wrapper.unmount()
  })
})

describe('MyRequestsView', () => {
  let wrapper
  let server

  async function open() {
    useAuthStore().token = 'x'
    const router = newRouter()
    await router.push('/requests')
    wrapper = mount(MyRequestsView, { global: { plugins: [i18n, router] }, attachTo: document.body })
    await flushPromises()
    return wrapper
  }
  const body = () => new DOMWrapper(document.body)
  const cards = () => wrapper.findAll('article')
  const card = (name) => cards().find((c) => c.find('h2').text() === `Семья: ${name}`)
  const button = (text, within = wrapper) => within.findAll('button').find((b) => b.text() === text)
  const links = (c) => c.findAll('a').map((a) => [a.text(), a.attributes('href')])
  const dialog = () => body().find('.confirm-panel')
  const refuse = (status, data) => Promise.reject(Object.assign(new Error('refused'), { response: { status, data } }))
  async function pressWithdraw(name) {
    const b = button('Отозвать', card(name))
    b.element.focus() // as a real click does
    await b.trigger('click')
    await flushPromises()
  }
  async function withdraw(name) {
    await pressWithdraw(name)
    await button('Отозвать', dialog()).trigger('click')
    await flushPromises()
  }

  beforeEach(() => {
    server = [OPEN(), PARTIAL(), ACCEPTED()]
    api.get.mockImplementation(async (url) => ({ data: url === '/requests' ? JSON.parse(JSON.stringify(server)) : { count: 1 } }))
    api.put.mockResolvedValue({ data: {} })
    api.delete.mockResolvedValue({ data: {} })
  })
  afterEach(() => { wrapper?.unmount(); wrapper = null })

  it('has a route of its own for whoever is signed in', () => {
    expect(routes.find((r) => r.name === 'my-requests')).toMatchObject({ path: '/requests', meta: { requiresAuth: true } })
  })

  it('shows what was asked, what was not accepted and the answer', async () => {
    await open()
    expect(cards().map((c) => c.find('h2').text())).toEqual(['Семья: Сақаба', 'Семья: Қасен', 'Семья: Құмар'])
    expect(cards().map((c) => c.find('.request__status').text())).toEqual(['На проверке', 'Принято частично: 2 из 3', 'Принято'])
    const parts = card('Қасен').findAll('.request__part')
    expect(parts.map((p) => [p.find('h3').text(), p.findAll('.change__main').map((l) => l.text())])).toEqual([
      ['Принято', ['Серік, сын', 'Марат, сын']], ['Не принято', ['Ержан, сын']],
    ])
    expect(card('Қасен').find('.request__answer').text()).toBe('Ответ модератора. Ержан уже записан сыном Марата.')
    expect(card('Сақаба').find('.request__answer').exists()).toBe(false)
    expect(card('Сақаба').find('h3').exists()).toBe(false)
  })

  it('filters by what is decided, with the numbers', async () => {
    await open()
    const filters = () => wrapper.findAll('.mine__filter').map((b) => [b.text(), b.attributes('aria-pressed')])
    expect(filters()).toEqual([['Все 3', 'true'], ['На проверке 1', 'false'], ['Решённые 2', 'false']])
    await button('На проверке 1').trigger('click')
    expect(cards()).toHaveLength(1)
    await button('Решённые 2').trigger('click')
    expect(cards().map((c) => c.find('h2').text())).toEqual(['Семья: Қасен', 'Семья: Құмар'])
    expect(filters()[2][1]).toBe('true')
  })

  it('leads to the family, and with ?from only where something was declined', async () => {
    await open()
    expect(links(card('Сақаба'))).toEqual([['Изменить', '/tree/1/family']])
    expect(links(card('Қасен'))).toEqual([['Открыть в дереве', '/tree/2'], ['Исправить и отправить снова', '/tree/2/family?from=3']])
    expect(links(card('Құмар'))).toEqual([['Открыть в дереве', '/tree/1']])
    expect(button('Отозвать', card('Қасен'))).toBeUndefined()
  })

  it('a family that is gone: no way to the tree, but the request can be withdrawn', async () => {
    const hide = (r) => ({
      ...r, family_id: null, items: r.items.map((i) => ({ ...i, family_id: null, after: i.after && { ...i.after, parent_id: null } })),
    })
    server = [OPEN(), PARTIAL()].map(hide)
    await open()
    expect(wrapper.findAll('article a')).toHaveLength(0)
    expect(card('Қасен').text()).toContain('Этой семьи больше нет или к ней нет доступа.')
    expect(button('Отозвать', card('Сақаба'))).toBeDefined()
  })

  it('several families to correct: a named link for each', async () => {
    const son = { parent_id: 50, parent_name: 'Ерболат' }
    server = [request(3, { status: 'partial', items: [add(50, 'Ерболат', {}, accepted), add(51, 'Жиен', son, declined)] })]
    await open()
    expect(links(cards()[0])).toEqual([['Открыть в дереве', '/tree/1'], ['Исправить и отправить снова', '/tree/50/family?from=3']])
    wrapper.unmount()
    server[0].items.push(add(52, 'Дос', {}, declined))
    await open()
    expect(links(cards()[0])).toEqual([
      ['Открыть в дереве', '/tree/1'], ['Исправить семью: Ерболат', '/tree/50/family?from=3'], ['Исправить семью: Сақаба', '/tree/1/family?from=3'],
    ])
  })

  it('several families in one request are told apart', async () => {
    server = [request(1, { items: [add(50, 'Ерболат'), add(51, 'Жиен', { parent_id: 50, parent_name: 'Ерболат' }, { family_id: 50, family_name: 'Ерболат' })] })]
    await open()
    expect(wrapper.findAll('.request__family').map((f) => f.text())).toEqual(['Семья: Сақаба', 'Семья: Ерболат'])
    expect(wrapper.text()).toContain('отец — Ерболат')
  })

  it('a long request is folded', async () => {
    server = [request(1, { items: Array.from({ length: 24 }, (_, i) => add(200 + i, `Бала ${i}`)) })]
    await open()
    expect(wrapper.findAll('.change')).toHaveLength(10)
    const more = button('Показать все изменения: 24')
    expect(more.attributes('aria-expanded')).toBe('false')
    await more.trigger('click')
    expect(wrapper.findAll('.change')).toHaveLength(24)
    expect(more.text()).toBe('Скрыть')
  })

  it('new answers count as seen once they are shown, and stay marked', async () => {
    const store = useRequestsStore()
    useAuthStore().token = 'x'
    store.unseen = 1
    let answer
    const shown = { data: server }
    api.get.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    await open()
    expect(api.put).not.toHaveBeenCalled()
    answer(shown)
    await flushPromises()
    expect(api.put.mock.calls).toEqual([['/requests/seen']])
    expect(store.unseen).toBe(0)
    expect(cards().map((c) => c.find('.request__fresh').exists())).toEqual([false, true, false])
    // Read again after a refusal: the server counts them as seen by now.
    server.forEach((r) => { r.seen = true })
    api.delete.mockImplementation(() => refuse(409, { error: 'family changed' }))
    await withdraw('Сақаба')
    expect(card('Қасен').find('.request__fresh').text()).toBe('новый ответ')
  })

  it('nothing new: the server is not asked to mark anything', async () => {
    server = [OPEN(), ACCEPTED()]
    await open()
    expect(api.put).not.toHaveBeenCalled()
  })

  it('a list that did not load can be asked for again and marks nothing as seen', async () => {
    api.get.mockRejectedValueOnce(new Error('offline'))
    await open()
    expect(wrapper.find('[role="alert"]').text()).toBe('Не удалось загрузить заявки.')
    expect(api.put).not.toHaveBeenCalled()
    await button('Повторить').trigger('click')
    await flushPromises()
    expect(cards()).toHaveLength(3)
  })

  it('an empty list, and an empty filter', async () => {
    server = []
    await open()
    expect(wrapper.text()).toContain('Заявок пока нет')
    wrapper.unmount()
    server = [ACCEPTED()]
    await open()
    await button('На проверке 0').trigger('click')
    expect(wrapper.text()).toContain('На проверке ничего нет.')
  })

  describe('withdrawing', () => {
    it('asks, naming who disappears; «Отмена» sends nothing', async () => {
      await open()
      await pressWithdraw('Сақаба')
      expect(dialog().text()).toContain('Отозвать заявку?')
      expect(dialog().text()).toContain('Новые люди из этой заявки будут удалены: Ерболат, Рахым.')
      expect(dialog().text()).toContain('Вернуть заявку будет нельзя.')
      await button('Отмена', dialog()).trigger('click')
      expect(api.delete).not.toHaveBeenCalled()
      expect(document.activeElement.textContent.trim()).toBe('Отозвать')
    })

    it('without new people it does not frighten with a deletion', async () => {
      server = [request(4, { items: [item('change', 12, state('Абай'), state('Абайхан'))] })]
      await open()
      await button('Отозвать').trigger('click')
      await flushPromises()
      expect(dialog().text()).not.toContain('удалены')
      expect(dialog().text()).toContain('Правки из заявки пропадут.')
    })

    it('takes the card away, says so, moves the focus and reads the family in the tree again', async () => {
      useAuthStore().token = 'x'
      const tree = useTreeStore()
      tree.persons = [{ id: 1, name: 'Сақаба' }, { id: 50, name: 'Ерболат', parent_id: 1 }]
      tree.refreshChildren = vi.fn(async () => {})
      await open()
      await withdraw('Сақаба')
      expect(api.delete.mock.calls).toEqual([['/requests/4']])
      expect(cards()).toHaveLength(2)
      expect(wrapper.find('[role="status"]').text()).toBe('Заявка отозвана. Семья: Сақаба')
      expect(document.activeElement).toBe(card('Қасен').find('h2').element)
      expect(tree.refreshChildren.mock.calls).toEqual([[[1]]])
    })

    it('the last one: the focus goes to the title', async () => {
      server = [OPEN()]
      await open()
      await withdraw('Сақаба')
      expect(document.activeElement).toBe(wrapper.find('h1').element)
    })

    it('people of others below: names them and keeps the card', async () => {
      api.delete.mockImplementation(() => refuse(409, { error: 'has others', names: ['Немере', 'Шөбере'] }))
      await open()
      await withdraw('Сақаба')
      expect(card('Сақаба').find('[role="alert"]').text()).toContain('Немере, Шөбере')
      expect(api.get).toHaveBeenCalledTimes(1)
      expect(dialog().exists()).toBe(false)
      expect(document.activeElement.textContent.trim()).toBe('Отозвать')
    })

    it.each([
      [409, 'request closed', 'Эту заявку уже решили или отозвали.'],
      [409, 'family changed', 'Семья только что изменилась, заявка не отозвана.'],
      [404, 'request not found', 'Такой заявки больше нет.'],
    ])('%s %s: says it and reads the list again', async (status, error, text) => {
      await open()
      api.delete.mockImplementation(() => {
        if (error !== 'family changed') server = [{ ...ACCEPTED(), id: 9, seen: false }, ...server.slice(1)]
        return refuse(status, { error })
      })
      await withdraw('Сақаба')
      expect(wrapper.text()).toContain(text)
      expect(api.get.mock.calls.filter(([url]) => url === '/requests')).toHaveLength(2)
      expect(document.activeElement).not.toBe(document.body)
    })

    it('a decided request stays in the list with the answer and the words at its card', async () => {
      await open()
      api.delete.mockImplementation(() => {
        server[0] = { ...server[0], status: 'declined', seen: false, note: 'Нет' }
        return refuse(409, { error: 'request closed' })
      })
      await withdraw('Сақаба')
      expect(card('Сақаба').find('.request__status').text()).toBe('Отклонено')
      expect(card('Сақаба').find('[role="alert"]').text()).toContain('уже решили')
      expect(card('Сақаба').find('.request__fresh').exists()).toBe(true)
    })

    it('the page was left meanwhile: nothing is read or marked any more', async () => {
      await open()
      let answer
      api.delete.mockImplementation(() => new Promise((_, reject) => { answer = reject }))
      await withdraw('Сақаба')
      wrapper.unmount()
      wrapper = null
      api.get.mockClear()
      api.put.mockClear()
      answer({ response: { status: 409, data: { error: 'request closed' } } })
      await flushPromises()
      expect([api.get.mock.calls, api.put.mock.calls]).toEqual([[], []])
    })

    describe('with the filter «На проверке»', () => {
      const filtered = async () => {
        await open()
        await button('На проверке 1').trigger('click')
      }

      it('decided meanwhile: the card with its answer is shown, not a seeming success', async () => {
        server = [OPEN(), ACCEPTED()]
        await filtered()
        let pressed
        api.put.mockImplementation(async () => {
          pressed = [wrapper.find('[aria-pressed="true"]').text(), card('Сақаба')?.find('.request__status').text()]
          return { data: {} }
        })
        api.delete.mockImplementation(() => {
          server[0] = { ...server[0], status: 'declined', seen: false, note: 'Нет' }
          return refuse(409, { error: 'request closed' })
        })
        await withdraw('Сақаба')
        expect(wrapper.find('[aria-pressed="true"]').text()).toBe('Все 2')
        expect(card('Сақаба').find('.request__answer').text()).toContain('Нет')
        expect(card('Сақаба').find('[role="alert"]').text()).toContain('уже решили')
        expect(document.activeElement).toBe(card('Сақаба').find('h2').element)
        expect(api.put).toHaveBeenCalledTimes(1)
        expect(pressed).toEqual(['Все 2', 'Отклонено'])
      })

      it('the family has changed: the card and the filter stay', async () => {
        await filtered()
        api.delete.mockImplementation(() => refuse(409, { error: 'family changed' }))
        await withdraw('Сақаба')
        expect(wrapper.find('[aria-pressed="true"]').text()).toBe('На проверке 1')
        expect(card('Сақаба').find('[role="alert"]').text()).toContain('заявка не отозвана')
      })

      it('no such request: it is said above the list; an answer that is hidden is not seen yet', async () => {
        server = [OPEN(), ACCEPTED()]
        await filtered()
        api.delete.mockImplementation(() => {
          server = [{ ...ACCEPTED(), seen: false }]
          return refuse(404, { error: 'request not found' })
        })
        await withdraw('Сақаба')
        expect(wrapper.find('[role="status"]').text()).toBe('Такой заявки больше нет.')
        expect(document.activeElement).toBe(wrapper.find('h1').element)
        expect(api.put).not.toHaveBeenCalled()
        await button('Решённые 1').trigger('click')
        await flushPromises()
        expect(api.put.mock.calls).toEqual([['/requests/seen']])
        expect(cards()[0].find('.request__fresh').exists()).toBe(true)
        await button('Все 1').trigger('click')
        await flushPromises()
        expect(api.put).toHaveBeenCalledTimes(1)
      })
    })

    it('a failure can be tried again', async () => {
      api.delete.mockRejectedValueOnce(new Error('offline'))
      await open()
      await withdraw('Сақаба')
      expect(card('Сақаба').find('[role="alert"]').text()).toBe('Не удалось отозвать заявку. Попробуйте ещё раз.')
      await withdraw('Сақаба')
      expect(card('Сақаба')).toBeUndefined()
    })
  })
})
