/**
 * The moderator's card of a change request: which changes can be accepted
 * together, what the card says of each, and what it sends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('../api', () => ({ default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

import i18n from '../i18n'
import RequestCard from '../components/moderation/RequestCard.vue'
import { firstPicks, keepPicks, newsOf, outcomeOf, pick, toAccept, toggleTick, touchedParents, unpick } from '../utils/requestReview'

const FATHER = { parent_id: 1, parent_name: 'Сақаба', parent_kind: 'person', parent_gender: 'm' }
const state = (name, extra = {}) => ({ name, gender: 'm', kind: 'person', ...FATHER, sort_order: null, status: '', note: null, ...extra })
const item = (id, action, person, before, after, extra = {}) => ({
  id, action, family_id: 1, family_name: 'Сақаба', person_id: person, before, after, result: null,
  now: null, texts: {}, warnings: [], children_count: 0, blocked: '', needs: [], ...extra,
})
const add = (id, name, extra = {}, after = {}) => item(id, 'add', 100 + id, null, state(name, after), extra)
const rename = (id, from, to, extra = {}) => item(id, 'change', 100 + id, state(from), state(to), extra)
const move = (id, name, to, extra = {}) =>
  item(id, 'change', 100 + id, state(name), state(name, { parent_id: to, parent_name: 'Құмар' }), extra)
const gone = (id, name, extra = {}) => item(id, 'delete', 100 + id, state(name), null, extra)
const card = (items, extra = {}) => ({
  id: 7, family_id: 1, family_name: 'Сақаба', source: 'шежіре деда', status: 'open', note: null,
  created_at: '2026-12-18T09:20:00Z', updated_at: '2026-12-18T09:20:00Z', decided_at: null, seen: true,
  author: { id: 5, name: 'Жанат' }, generation: 12, path: [{ id: 2, name: 'Керей' }, { id: 4, name: 'Сеңге' }],
  version: 'v1', items, ...extra,
})

const list = (set) => [...set].sort((a, b) => a - b)
const idsOf = (n, from = 1) => Array.from({ length: n }, (_, i) => i + from)

describe('what can be accepted together', () => {
  // A new father, his son, the son's son.
  const line = [add(1, 'A'), add(2, 'B', { needs: [1] }), add(3, 'C', { needs: [2] }), add(4, 'D')]

  it('ticks all at first, but for what cannot be, what has changed and what needs it', () => {
    expect(list(firstPicks(line))).toEqual([1, 2, 3, 4])
    expect(list(firstPicks([...line, add(5, 'E', { blocked: 'parent_gone' })]))).toEqual([1, 2, 3, 4])
    expect(list(firstPicks(line.map((i) => (i.id === 2 ? { ...i, warnings: ['changed'] } : i))))).toEqual([1, 4])
    expect(list(firstPicks([add(1, 'A', { warnings: ['namesake'] })]))).toEqual([1])
  })

  it('a tick takes along all it needs, an untick all that needs it', () => {
    expect(list(pick(line, new Set([4]), 3))).toEqual([1, 2, 3, 4])
    expect(list(unpick(line, new Set([1, 2, 3, 4]), 1))).toEqual([4])
    expect(list(unpick(line, new Set([1, 2, 3, 4]), 3))).toEqual([1, 2, 4])
  })

  it('a tick given back gives back those that lost theirs only along with it', () => {
    // A father, his sons B and C, B's son D; E apart.
    const kin = [add(1, 'A'), add(2, 'B', { needs: [1] }), add(3, 'C', { needs: [1] }), add(4, 'D', { needs: [2] }), add(5, 'E')]
    let ticks = { picked: new Set([1, 2, 3, 4, 5]), along: new Set() }
    const turn = (id, isOn) => { ticks = toggleTick(kin, ticks.picked, ticks.along, id, isOn) }
    turn(3, false) // by hand
    turn(1, false)
    expect(list(ticks.picked)).toEqual([5])
    turn(1, true)
    expect(list(ticks.picked)).toEqual([1, 2, 4, 5])
    expect(list(ticks.along)).toEqual([])
    // A grandson unticked by hand stays so; his father comes back with the grandfather.
    turn(4, false)
    turn(1, false)
    turn(1, true)
    expect(list(ticks.picked)).toEqual([1, 2, 5])
    // What is taken along by a tick of another brings back the rest.
    turn(1, false)
    turn(3, true)
    expect(list(ticks.picked)).toEqual([1, 2, 3, 5])
  })

  it('needs may be mutual', () => {
    const both = [move(1, 'A', 102, { needs: [2] }), move(2, 'B', 101, { needs: [1] })]
    expect(list(pick(both, new Set(), 1))).toEqual([1, 2])
    expect(list(unpick(both, new Set([1, 2]), 2))).toEqual([])
  })

  it('keeps the ticks over a fresh card, as far as they still hold', () => {
    const was = [add(1, 'A'), add(2, 'B', { needs: [1] }), add(3, 'C'), add(4, 'D'), add(5, 'E', { blocked: 'gone' })]
    const keep = (now, picked) => list(keepPicks(was, now, new Set(picked)))
    expect(keep(was, [1, 3])).toEqual([1, 3])
    // Blocked by now; changed by now; new; not blocked any more.
    const now = [{ ...was[0], blocked: 'gone' }, { ...was[1], blocked: 'needs' }, { ...was[2], warnings: ['changed'] }, was[3], { ...was[4], blocked: '' }, add(6, 'F')]
    expect(keep(now, [1, 2, 3, 4])).toEqual([4])
    // Seen as changed already and ticked all the same.
    const changed = [add(1, 'A', { warnings: ['changed'] })]
    expect(list(keepPicks(changed, changed, new Set([1])))).toEqual([1])
    // A new need that is not ticked.
    expect(keep([was[0], was[1], { ...was[2], needs: [1] }, was[3], was[4]], [3, 4])).toEqual([4])
  })

  it('a tick is for what was shown: another state or another wish has none', () => {
    const was = [rename(1, 'A', 'B', { warnings: ['changed'], now: state('Y') }), rename(2, 'C', 'D'), rename(3, 'E', 'F'), add(4, 'G', { needs: [1] })]
    const keep = (now, picked) => list(keepPicks(was, now, new Set(picked)))
    const news = (now) => list(newsOf(was, now))
    // «Сейчас Y» was ticked, it is Z by now: he and who needs him lose their ticks.
    const other = was.map((i) => (i.id === 1 ? { ...i, now: state('Z') } : i))
    expect(keep(other, [1, 2, 3, 4])).toEqual([2, 3])
    expect(news(other)).toEqual([1])
    // The rename is a deletion under the same id.
    const deleted = was.map((i) => (i.id === 2 ? { ...i, action: 'delete', after: null } : i))
    expect(news(deleted)).toEqual([2])
    expect(keep(deleted, [1, 2, 3, 4])).toEqual([1, 3, 4])
    expect(keep(deleted, [1, 3, 4])).toEqual([1, 3, 4])
    // Who needs what has changed goes with it.
    expect(keep(was.map((i) => (i.id === 1 ? { ...i, after: state('X') } : i)), [1, 2, 3, 4])).toEqual([2, 3])
    // Who was unticked on purpose stays so, also when only the father is called otherwise.
    const renamed = was.map((i) => (i.id === 3 ? rename(3, 'E', 'F', { before: state('E', { parent_name: 'X' }) }) : i))
    expect(keep(renamed, [2])).toEqual([2])
    expect(news(renamed)).toEqual([])
    expect(news([...was, add(5, 'H')])).toEqual([5])
    expect(keep([...was, add(5, 'H')], [2])).toEqual([2])
    expect(news(was.map((i) => (i.id === 4 ? { ...i, texts: { history: 'X' } } : i)))).toEqual([4])
  })

  it('a tick of a deletion is not one for publishing, and the other way round', () => {
    const born = item(1, 'add', 50, null, state('A'))
    const end = item(2, 'delete', 50, state('A'), null)
    expect([...newsOf([born, end], [born])]).toEqual([1])
    expect([...newsOf([born], [born, end])]).toContain(2)
    expect([...newsOf([born, end], [born, { ...end, blocked: 'has_children' }])]).toEqual([1, 2])
  })

  it('somebody new who is to be deleted: a change in either half takes the tick off', () => {
    const both = (one = {}, two = {}) => [item(1, 'add', 50, null, state('A'), one), item(2, 'delete', 50, state('A'), null, two)]
    const keep = (now) => list(keepPicks(both(), now, new Set([2])))
    expect(keep(both())).toEqual([2])
    for (const now of [
      both({ texts: { history: 'X' } }), both({ after: state('B') }), both({ warnings: ['changed'], now: state('C') }),
      both({ blocked: 'parent_gone' }), both({ warnings: ['hidden_father'] }), both({}, { before: state('B') }), both().slice(1),
    ]) {
      expect(keep(now)).toEqual([])
      expect([...newsOf(both(), now)]).toContain(2)
    }
  })

  it('a new namesake or hidden father is a change, children who stay are not', () => {
    const was = [add(1, 'A'), add(2, 'B', { warnings: ['namesake'] }), add(3, 'C')]
    const warn = (id, ...warnings) => was.map((i) => (i.id === id ? { ...i, warnings } : i))
    const news = (now) => list(newsOf(was, now))
    expect(news(warn(1, 'namesake'))).toEqual([1])
    expect(news(warn(1, 'hidden_father'))).toEqual([1])
    expect(news(warn(2, 'namesake', 'hidden_father'))).toEqual([2])
    expect(news(warn(1, 'children_stay'))).toEqual([])
    // One that has gone leaves nothing to look at again.
    expect(news(warn(2))).toEqual([])
    expect(list(keepPicks(was, warn(1, 'namesake'), new Set([1, 2, 3])))).toEqual([2, 3])
  })

  it('all that is on the card accepted is «accepted», whatever the server counts', () => {
    const both = [item(1, 'add', 50, null, state('A'), { blocked: 'parent_gone' }), item(2, 'delete', 50, state('A'), null)]
    expect(outcomeOf('partial', both, [2])).toBe('accepted')
    expect(outcomeOf('partial', [...both, add(3, 'B')], [2])).toBe('partial')
    expect(outcomeOf('declined', both, [])).toBe('declined')
  })

  it('somebody new who is to be deleted: both are accepted when they can be', () => {
    const both = (one = {}, two = {}) => [item(1, 'add', 50, null, state('A'), one), item(2, 'delete', 50, state('A'), null, two)]
    expect(list(firstPicks(both()))).toEqual([2])
    expect(list(toAccept(both(), new Set([2])))).toEqual([1, 2])
    expect(list(toAccept(both(), new Set()))).toEqual([])
    expect(list(toAccept(both({ blocked: 'parent_gone' }), new Set([2])))).toEqual([2])
    // The deletion is impossible: he can still be published.
    expect(list(firstPicks(both({}, { blocked: 'has_children' })))).toEqual([1])
    // The new father of one who is deleted is not wanted: no reason to keep the son.
    expect(list(toAccept([...both({ needs: [3] }), add(3, 'F')], new Set([2])))).toEqual([2])
    expect(list(toAccept([...both({ needs: [3] }), add(3, 'F')], new Set([2, 3])))).toEqual([1, 2, 3])
  })

  it('names the parents whose children may have changed', () => {
    const order = item(4, 'order', 60, state('Айша', { order: [] }), state('Айша', { order: [] }))
    const moved = move(1, 'A', 70, { now: state('A', { parent_id: 80 }) })
    expect(list(touchedParents(card([moved, gone(2, 'B'), order])))).toEqual([1, 60, 70, 80])
  })
})

let wrapper
async function show(request, props = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:x(.*)*', component: { template: '<i/>' } }] })
  wrapper = mount(RequestCard, { props: { item: request, ...props }, global: { plugins: [i18n, router] }, attachTo: document.body })
  await router.isReady()
  return wrapper
}
const button = (text) => wrapper.findAll('button').find((b) => b.text().startsWith(text))
const rows = () => wrapper.findAll('.row')
const row = (name) => rows().find((r) => r.find('.change__main').text().includes(name))
const tickOf = (name) => row(name).find('input[type=checkbox]')
const ticked = () => rows().filter((r) => r.find('input:checked').exists()).map((r) => r.find('.change__main').text())
const said = (el) => el.html().replace(/<!--.*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const described = (el) => (el.attributes('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')

beforeEach(() => { i18n.global.locale.value = 'ru' })
afterEach(() => { wrapper?.unmount(); wrapper = null })

describe('RequestCard', () => {
  const four = () => [add(1, 'Ерболат'), add(2, 'Рахым', { warnings: ['namesake'] }), rename(3, 'Зейнолла', 'Зейнолда', { warnings: ['children_stay'], children_count: 2 }), gone(4, 'Бабышан')]

  it('says whose family it is, where it stands, who asks, when and from where', async () => {
    await show(card(four()))
    const head = said(wrapper.find('header'))
    for (const s of ['Семья: Сақаба', '12 колено · Керей › Сеңге', 'Автор: Жанат', 'Отправлено', 'Источник: шежіре деда']) expect(head).toContain(s)
    const link = wrapper.find('header a')
    expect([link.attributes('href'), link.attributes('target')]).toEqual(['/tree/1', '_blank'])
  })

  it('an author without a name and one who is gone', async () => {
    await show(card(four(), { author: { id: 5, name: '' }, source: null, generation: null, path: [] }))
    expect(wrapper.text()).toContain('Автор: Пользователь №5')
    await wrapper.setProps({ item: card(four(), { author: null, family_id: null }) })
    expect(wrapper.text()).not.toContain('Автор:')
    expect(wrapper.find('header a').exists()).toBe(false)
  })

  it('accepts a part with an answer', async () => {
    await show(card(four()))
    expect(ticked()).toHaveLength(4)
    expect(button('Принять').text()).toBe('Принять 4 из 4')
    await tickOf('Рахым').setValue(false)
    expect(button('Принять').text()).toBe('Принять 3 из 4')
    await wrapper.find('textarea').setValue('  Рахым уже записан ')
    await button('Принять').trigger('click')
    expect(wrapper.emitted('decide')).toEqual([[{ accept: [1, 3, 4], note: 'Рахым уже записан' }]])
  })

  it('declines all at once, whatever is ticked; nothing ticked is not a way to do it', async () => {
    await show(card([add(1, 'Ерболат')]))
    expect(wrapper.text()).toContain('Автор увидит')
    await tickOf('Ерболат').setValue(false)
    expect(button('Принять').text()).toBe('Принять 0 из 1')
    expect(button('Принять').attributes('disabled')).toBeDefined()
    await tickOf('Ерболат').setValue(true)
    await button('Отклонить всё').trigger('click')
    expect(wrapper.emitted('decide')).toEqual([[{ accept: [], note: '' }]])
  })

  it('ticks follow what needs what, and it is said', async () => {
    await show(card([add(1, 'Әке'), add(2, 'Бала', { needs: [1] }, { parent_id: 101, parent_name: 'Әке' }), add(3, 'Немере', { needs: [2] }, { parent_id: 102, parent_name: 'Бала' })]))
    expect(described(tickOf('Бала'))).toContain('Только вместе с: Әке')
    await tickOf('Әке').setValue(false)
    expect(ticked()).toEqual([])
    expect(wrapper.find('[role=status]').text()).toBe('Вместе с этим снято: Бала, Немере')
    await tickOf('Немере').setValue(true)
    expect(ticked()).toHaveLength(3)
    expect(wrapper.find('[role=status]').text()).toBe('Вместе с этим отмечено: Әке, Бала')
  })

  it('ticking a father again gives back the children unticked only along with him', async () => {
    const under = (name, id) => add(id, name, { needs: [1] }, { parent_id: 101, parent_name: 'Әке' })
    await show(card([add(1, 'Әке'), under('Бала', 2), under('Қыз', 3)]))
    await tickOf('Қыз').setValue(false)
    await tickOf('Әке').setValue(false)
    expect(ticked()).toEqual([])
    await tickOf('Әке').setValue(true)
    expect(ticked()).toHaveLength(2)
    expect(tickOf('Қыз').element.checked).toBe(false)
    expect(wrapper.find('[role=status]').text()).toBe('Вместе с этим отмечено: Бала')
  })

  it('a fresh card gives back no tick of what is news', async () => {
    const items = [add(1, 'Әке'), add(2, 'Бала', { needs: [1] })]
    await show(card(items))
    await tickOf('Әке').setValue(false)
    await wrapper.setProps({ item: card([items[0], { ...items[1], warnings: ['namesake'] }], { version: 'v2' }) })
    await tickOf('Әке').setValue(true)
    expect(ticked()).toHaveLength(1)
    expect(tickOf('Бала').element.checked).toBe(false)
  })

  it('a deletion takes along the moves of the children', async () => {
    await show(card([gone(1, 'Бабышан', { needs: [2] }), move(2, 'Жиен', 70)]))
    await tickOf('Жиен').setValue(false)
    expect(ticked()).toEqual([])
    await tickOf('Бабышан').setValue(true)
    expect(ticked()).toHaveLength(2)
  })

  it('what cannot be accepted has no tick but a reason', async () => {
    const blocks = { gone: 'записи больше нет', parent_gone: 'отца или матери', cycle: 'ниже', has_children: 'дети или жёны', invalid: 'связанным записям', needs: 'A0' }
    const items = Object.keys(blocks).map((blocked, i) => add(i + 1, `A${i}`, { blocked, needs: blocked === 'needs' ? [1] : [] }))
    await show(card([...items, add(9, 'Жақсы')]))
    expect(wrapper.findAll('input[type=checkbox]')).toHaveLength(1)
    Object.values(blocks).forEach((why, i) => expect(described(row(`A${i}`))).toContain(why))
    expect(button('Принять').text()).toBe('Принять 1 из 7')
  })

  it('what has changed since is not ticked and says from what to what', async () => {
    const changed = { warnings: ['changed'] }
    const other = { parent_id: 80, parent_name: 'Айша', parent_kind: 'wife', parent_gender: 'f' }
    await show(card([
      rename(1, 'Зейнолла', 'Зейнолда', { ...changed, now: state('Зейнулла') }),
      move(2, 'Абай', 70, { ...changed, now: state('Абайхан', other) }),
      gone(3, 'Бабышан', { ...changed, now: state('Бабышан', { gender: 'f' }) }),
      add(4, 'Ерболат', { ...changed, now: state('Ербол') }),
      item(5, 'order', 60, state('Бану', { order: [{ id: 1, name: 'Я' }, { id: 2, name: 'Б' }] }), state('Бану', { order: [{ id: 2, name: 'Б' }, { id: 1, name: 'Я' }] }),
        { ...changed, now: state('Бану', { order: [{ id: 1, name: 'Я' }] }) }),
    ]))
    expect(ticked()).toEqual([])
    expect(described(tickOf('Зейнолла'))).toContain('при отправке было «Зейнолла», сейчас «Зейнулла», просят «Зейнолда»')
    // Only what is asked for counts: his name is another one, but nobody asks for it.
    expect(described(tickOf('Абай'))).toContain('при отправке было «отец — Сақаба», сейчас «мать — Айша», просят «отец — Құмар»')
    expect(described(tickOf('Бабышан'))).toContain('при отправке было «сын», сейчас «дочь», просят удалить')
    expect(described(tickOf('Ерболат'))).toContain('при отправке было «Ерболат», сейчас «Ербол»')
    expect(described(tickOf('Бану'))).toContain('при отправке было «Я, Б», сейчас «Я», просят «Б, Я»')
    await tickOf('Зейнолла').setValue(true)
    expect(button('Принять').text()).toBe('Принять 1 из 5')
  })

  it('what waits for a blocked change still says how it has changed since', async () => {
    await show(card([
      add(1, 'Әке', { blocked: 'gone' }),
      add(2, 'Ерболат', { blocked: 'needs', needs: [1], warnings: ['changed'], now: state('Ербол') }),
      add(3, 'Жоқ', { blocked: 'gone', warnings: ['changed'], now: state('Жоғал') }),
    ]))
    expect(described(row('Ерболат'))).toContain('при отправке было «Ерболат», сейчас «Ербол»')
    expect(described(row('Жоқ'))).not.toContain('при отправке')
  })

  it('says the other warnings, without calling everyone below children', async () => {
    const wife = { kind: 'wife', gender: 'f' }
    await show(card([...four(), add(5, 'Айша', { warnings: ['namesake'] }, wife), add(6, 'Дос', { warnings: ['hidden_father'] })]))
    expect(described(tickOf('Рахым'))).toContain('Такой ребёнок')
    expect(described(tickOf('Айша'))).toContain('Такая жена')
    expect(described(tickOf('Зейнолла'))).toContain('Ниже остаются: 2')
    expect(described(tickOf('Зейнолла'))).not.toContain('дет')
    expect(described(tickOf('Дос'))).toContain('вне дерева')
  })

  it('every tick has a name of its own change', async () => {
    await show(card(four()))
    const names = wrapper.findAll('input[type=checkbox]').map((i) => wrapper.find(`label[for="${i.element.id}"]`).text())
    expect(names).toEqual(['Добавить: Ерболат', 'Добавить: Рахым', 'Переименовать: Зейнолла', 'Удалить: Бабышан'])
  })

  it('shows the texts of a new person', async () => {
    await show(card([add(1, 'Ерболат', { texts: { alt_name: 'Ерекең', history: 'Батыр' } })]))
    expect(wrapper.findAll('dt').map((x) => x.text())).toEqual(['Второе имя', 'История'])
    expect(wrapper.findAll('dd').map((x) => x.text())).toEqual(['Ерекең', 'Батыр'])
  })

  it('links to the person and to a parent who is not the head, in another tab', async () => {
    await show(card([add(1, 'Ерболат'), move(2, 'Абай', 70), gone(3, 'Бабышан', { person_id: null, blocked: 'gone' })]))
    const links = (name) => row(name).findAll('a').map((a) => [a.attributes('href'), a.attributes('target')])
    expect(links('Ерболат')).toEqual([['/person/101', '_blank']])
    expect(links('Абай')).toEqual([['/person/102', '_blank'], ['/tree/70', '_blank']])
    expect(links('Бабышан')).toEqual([])
  })

  it('the head deleted by the old button: no link to him, no promise to publish', async () => {
    // As the server gives it: the family_id is gone with him, the child has no father now.
    const orphan = add(1, 'Жетім', { family_id: null, blocked: 'parent_gone', warnings: ['changed'], now: state('Жетім', { parent_id: null, parent_name: '' }) },
      { parent_id: 50, parent_name: 'Жайнагүл' })
    await show(card([orphan], { family_id: null, family_name: 'Жайнагүл' }))
    expect(row('Жетім').findAll('a').map((a) => a.attributes('href'))).toEqual(['/person/101'])
    expect(described(row('Жетім'))).toContain('отца или матери')
    expect(described(row('Жетім'))).not.toContain('Опубликуется')
  })

  it('groups by family when there are several', async () => {
    await show(card(four()))
    expect(wrapper.findAll('h3')).toHaveLength(0)
    await wrapper.setProps({ item: card([...four(), add(5, 'Немере', { family_id: 101, family_name: 'Ерболат' })], { version: 'v2' }) })
    expect(wrapper.findAll('h3').map((x) => x.text())).toEqual(['Семья: Сақаба', 'Семья: Ерболат'])
  })

  it('a long request is folded; what is not shown is counted', async () => {
    await show(card(idsOf(14).map((id) => add(id, `N${id}`, id === 14 ? { blocked: 'invalid' } : id === 13 ? { warnings: ['changed'], now: state('X') } : {}))))
    expect(rows()).toHaveLength(10)
    expect(wrapper.text()).toContain('Не показано: 4. Из них отмечено 2, с замечаниями 2.')
    await button('Показать все').trigger('click')
    expect(rows()).toHaveLength(14)
    expect(wrapper.text()).not.toContain('Не показано')
    expect(button('Принять').text()).toBe('Принять 12 из 14')
  })

  it('new and to be deleted: one line, both are accepted', async () => {
    const both = (two = {}) => [item(1, 'add', 50, null, state('Ерболат')), item(2, 'delete', 50, state('Ерболат'), null, two)]
    await show(card(both()))
    expect(rows()).toHaveLength(1)
    expect(said(rows()[0])).toContain('Удалить Ерболат, сын')
    await button('Принять').trigger('click')
    expect(wrapper.emitted('decide')[0][0].accept).toEqual([1, 2])
    await wrapper.setProps({ item: card(both({ blocked: 'has_children' }), { version: 'v2' }) })
    expect(rows()).toHaveLength(2)
    expect(ticked()).toEqual([])
    await tickOf('Ерболат').setValue(true)
    await button('Принять').trigger('click')
    expect(wrapper.emitted('decide')[1][0].accept).toEqual([1])
  })

  it('a fresh card keeps the answer and the ticks', async () => {
    await show(card(four()))
    await tickOf('Рахым').setValue(false)
    await wrapper.find('textarea').setValue('Есть')
    const fresh = four()
    fresh[0].warnings = ['changed']
    fresh[0].now = state('Ербол')
    await wrapper.setProps({ item: card(fresh, { version: 'v2' }), error: 'Заявка изменилась.' })
    expect(wrapper.find('textarea').element.value).toBe('Есть')
    expect(button('Принять').text()).toBe('Принять 2 из 4')
    expect(wrapper.find('[role=alert]').text()).toBe('Заявка изменилась.')
  })

  it('a line that has changed under the moderator is marked, also in a folded list', async () => {
    const items = idsOf(14).map((id) => rename(id, `N${id}`, `M${id}`))
    await show(card(items))
    const fresh = items.map((i) => (i.id === 13 ? gone(13, 'N13') : i.id === 12 ? { ...i, warnings: ['changed'], now: state('Z') } : i))
    await wrapper.setProps({ item: card([...fresh, add(15, 'Жаңа')], { version: 'v2' }) })
    expect(rows()).toHaveLength(13)
    expect(described(tickOf('N13'))).toContain('Изменилось, пока вы смотрели заявку')
    expect(described(tickOf('N12'))).toContain('Изменилось, пока вы смотрели заявку')
    expect(described(tickOf('Жаңа'))).toContain('Изменилось, пока вы смотрели заявку')
    expect(described(tickOf('N1'))).toBe('')
    expect(wrapper.text()).toContain('Не показано: 2.')
    expect(['N12', 'N13', 'Жаңа'].map((name) => tickOf(name).element.checked)).toEqual([false, false, false])
    expect(wrapper.find('[role=status]').text()).toBe('После обновления снято: N12, N13')
    await button('Принять').trigger('click')
    expect(wrapper.emitted('decide')[0][0].accept).toEqual([...idsOf(11), 14])
    // Another reading with nothing new: the marks stay.
    await wrapper.setProps({ item: card([...fresh, add(15, 'Жаңа')], { version: 'v3' }) })
    expect(described(tickOf('N13'))).toContain('Изменилось')
    await tickOf('N13').setValue(true)
    expect(button('Принять').text()).toBe('Принять 13 из 15')
  })

  it('a marked line that is ticked again has been seen: the mark goes, a second change is news', async () => {
    const items = idsOf(14).map((id) => rename(id, `N${id}`, `M${id}`))
    const warned = (warning) => items.map((i) => (i.id === 13 ? { ...i, warnings: warning } : i))
    await show(card(items))
    await wrapper.setProps({ item: card(warned(['namesake']), { version: 'v2' }) })
    expect(tickOf('N13').element.checked).toBe(false)
    expect(described(tickOf('N13'))).toContain('Изменилось, пока вы смотрели заявку')
    tickOf('N13').element.focus()
    await tickOf('N13').setValue(true)
    // It stays where it was ticked, though only marked lines are shown out of a folded list.
    expect(document.activeElement).toBe(tickOf('N13').element)
    expect(described(tickOf('N13'))).not.toContain('Изменилось, пока вы смотрели заявку')
    expect([...wrapper.emitted('draft').at(-1)[0].news]).toEqual([])
    await wrapper.setProps({ item: card(warned(['namesake', 'hidden_father']), { version: 'v3' }) })
    expect(tickOf('N13').element.checked).toBe(false)
    expect(described(tickOf('N13'))).toContain('Изменилось, пока вы смотрели заявку')
    await tickOf('N13').setValue(true)
    await tickOf('N13').setValue(false)
    expect(described(tickOf('N13'))).not.toContain('Изменилось, пока вы смотрели заявку')
  })

  it('a marked line ticked again stays in sight when the card comes back from its draft', async () => {
    const items = idsOf(14).map((id) => rename(id, `N${id}`, `M${id}`))
    await show(card(items))
    await wrapper.setProps({ item: card(items.map((i) => (i.id === 13 ? { ...i, warnings: ['namesake'] } : i)), { version: 'v2' }) })
    await tickOf('N13').setValue(true)
    const draft = wrapper.emitted('draft').at(-1)[0]
    wrapper.unmount()
    await show(card(items.map((i) => (i.id === 13 ? { ...i, warnings: ['namesake'] } : i)), { version: 'v2' }), { draft })
    expect(rows()).toHaveLength(11)
    expect(tickOf('N13').element.checked).toBe(true)
  })

  it('a marked line that is only taken along keeps its mark', async () => {
    const items = [add(1, 'Әке'), add(2, 'Бала', { needs: [1] })]
    await show(card(items))
    await wrapper.setProps({ item: card([{ ...items[0], warnings: ['namesake'] }, items[1]], { version: 'v2' }) })
    expect(ticked()).toEqual([])
    await tickOf('Бала').setValue(true)
    expect(ticked()).toHaveLength(2)
    expect(described(tickOf('Әке'))).toContain('Изменилось, пока вы смотрели заявку')
  })

  it('goes on from a draft by the rules of a fresh card', async () => {
    await show(card(four()))
    await tickOf('Рахым').setValue(false)
    await wrapper.find('textarea').setValue('Есть')
    const draft = wrapper.emitted('draft').at(-1)[0]
    wrapper.unmount()
    await show(card(four()), { draft })
    expect(wrapper.find('textarea').element.value).toBe('Есть')
    expect(button('Принять').text()).toBe('Принять 3 из 4')
    wrapper.unmount()
    await show(card([...four().slice(0, 2), gone(3, 'Зейнолла'), four()[3]], { version: 'v2' }), { draft })
    expect(tickOf('Рахым').element.checked).toBe(false)
    expect(described(tickOf('Зейнолла'))).toContain('Изменилось')
    expect(tickOf('Зейнолла').element.checked).toBe(false)
    expect(button('Принять').text()).toBe('Принять 2 из 4')
  })

  it('new and to be deleted, neither possible: both are said, each with its reason', async () => {
    await show(card([item(1, 'add', 50, null, state('Ерболат'), { blocked: 'parent_gone' }), item(2, 'delete', 50, state('Ерболат'), null, { blocked: 'has_children' })]))
    expect(rows().map((r) => r.find('.change__action').text())).toEqual(['Добавить', 'Удалить'])
    expect(described(rows()[0])).toContain('отца или матери')
    expect(described(rows()[1])).toContain('Удалить нельзя')
  })

  it('a decision on its way: nothing can be sent or ticked', async () => {
    await show(card(four()), { busy: true })
    expect(button('Принять').attributes('disabled')).toBeDefined()
    expect(button('Отклонить всё').attributes('disabled')).toBeDefined()
    expect(tickOf('Рахым').attributes('disabled')).toBeDefined()
  })
})
