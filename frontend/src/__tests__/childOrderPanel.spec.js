/**
 * ChildOrderPanel: ↑/↓ moves, edge buttons disabled, focus kept on the moved
 * row, «Сохранить порядок» sends only changed lists, error → message + retry
 * (only lists still unsaved), Esc / «Отмена» close.
 * Real Pinia store; only `api.put` is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }))
import api from '../api'
import i18n from '../i18n'
import ChildOrderPanel from '../components/profile/ChildOrderPanel.vue'

const P = (id, name, parent_id, extra = {}) => ({ id, name, parent_id, ...extra })
const PARENT = P(96, '18.Жанжігіт', 90)
const OWN = [P(103, 'Күнбөпе', 96, { kind: 'wife' }), P(104, 'Жүзбике', 96, { kind: 'wife' }), P(150, 'Сайболат', 96)]
const SONS = [P(111, 'Байғазы', 103), P(112, 'Барғана', 103), P(113, 'Елқазы', 103)]
const GROUPS = () => [
  { title: null, parentId: 96, children: OWN.map((p) => ({ ...p })) },
  { title: 'Күнбөпе: дети', parentId: 103, children: SONS.map((p) => ({ ...p })) },
]

let wrapper

function mountPanel(groups = GROUPS()) {
  wrapper = mount(ChildOrderPanel, {
    props: { parent: PARENT, groups },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  return wrapper
}

const lists = () => wrapper.findAll('.order__list')
const names = (gi) => lists()[gi].findAll('.order__name').map((n) => n.text())
const rows = (gi) => lists()[gi].findAll('.order__row')
const up = (gi, i) => rows(gi)[i].find('button[aria-label="Выше"]')
const down = (gi, i) => rows(gi)[i].find('button[aria-label="Ниже"]')
const saveBtn = () => wrapper.find('.order__save')
const echo = (url, body) => ({
  data: body.ids.map((id, i) => ({ id, name: String(id), parent_id: Number(url.split('/')[2]), sort_order: i + 1 })),
})

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'ru'
  api.put.mockReset()
  api.put.mockImplementation(async (url, body) => echo(url, body))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('ChildOrderPanel baibishe', () => {
  const tags = () => rows(0).map((r) => r.find('.order__tag').exists() ? r.find('.order__tag').text() : '')
  it('marks the first wife as baibishe and moves the mark on reorder', async () => {
    mountPanel()
    expect(tags()).toEqual(['бәйбіше', '', ''])
    await down(0, 0).trigger('click')
    await flushPromises()
    expect(names(0)).toEqual(['Жүзбике', 'Күнбөпе', 'Сайболат'])
    expect(tags()).toEqual(['бәйбіше', '', ''])
    expect(wrapper.findAll('.order__tag')).toHaveLength(1)
  })
  it('shows the order hint', () => {
    mountPanel()
    expect(wrapper.find('.order__hint').text()).toBe('Старший — первым. Сохраняется сразу для всех детей.')
  })
})

describe('ChildOrderPanel', () => {
  it('renders a titled dialog, one list per group, numbered rows', () => {
    mountPanel()
    const dialog = wrapper.find('[role="dialog"]')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(wrapper.text()).toContain('Порядок детей')
    expect(wrapper.text()).toContain('18.Жанжігіт')
    expect(wrapper.text()).toContain('Старший — первым')
    expect(lists()).toHaveLength(2)
    expect(names(0)).toEqual(['Күнбөпе', 'Жүзбике', 'Сайболат'])
    expect(wrapper.findAll('.order__group-title').map((h) => h.text())).toEqual(['Күнбөпе: дети'])
    expect(rows(1).map((r) => r.find('.order__num').text())).toEqual(['1', '2', '3'])
  })

  it('↑ on the first and ↓ on the last row are disabled', () => {
    mountPanel()
    expect(up(0, 0).attributes('disabled')).toBeDefined()
    expect(down(0, 0).attributes('disabled')).toBeUndefined()
    expect(down(0, 2).attributes('disabled')).toBeDefined()
    expect(up(0, 2).attributes('disabled')).toBeUndefined()
  })

  it('↓ on the first row moves it down and keeps focus on its button', async () => {
    mountPanel()
    await down(0, 0).trigger('click')
    expect(names(0)).toEqual(['Жүзбике', 'Күнбөпе', 'Сайболат'])
    await flushPromises()
    expect(document.activeElement).toBe(down(0, 1).element)
    // Moved to the bottom: ↓ is disabled there, so focus goes to its ↑.
    await down(0, 1).trigger('click')
    await flushPromises()
    expect(names(0)).toEqual(['Жүзбике', 'Сайболат', 'Күнбөпе'])
    expect(document.activeElement).toBe(up(0, 2).element)
  })

  it('the move buttons are named by the row (aria-describedby)', () => {
    mountPanel()
    const id = up(1, 1).attributes('aria-describedby')
    expect(document.getElementById(id).textContent).toBe('Барғана')
  })

  it('«Сохранить порядок» sends only the changed list', async () => {
    mountPanel()
    await down(0, 0).trigger('click')
    await saveBtn().trigger('click')
    await flushPromises()
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(api.put).toHaveBeenCalledWith('/persons/96/children/order', { ids: [104, 103, 150] })
    expect(wrapper.emitted('close')).toEqual([[{ saved: true }]])
  })

  it('nothing changed: closes without a request', async () => {
    mountPanel()
    await saveBtn().trigger('click')
    await flushPromises()
    expect(api.put).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toEqual([[{ saved: false }]])
  })

  it('error: message, the order stays, retry sends again', async () => {
    api.put.mockRejectedValueOnce(Object.assign(new Error('500'), { response: { status: 500 } }))
    mountPanel()
    await up(1, 2).trigger('click')
    await saveBtn().trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toContain('Не удалось сохранить порядок')
    expect(names(1)).toEqual(['Байғазы', 'Елқазы', 'Барғана'])
    expect(wrapper.emitted('close')).toBeUndefined()
    await wrapper.find('.order__retry').trigger('click')
    await flushPromises()
    expect(api.put).toHaveBeenCalledTimes(2)
    expect(api.put.mock.calls[1]).toEqual(['/persons/103/children/order', { ids: [111, 113, 112] }])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.emitted('close')).toEqual([[{ saved: true }]])
  })

  it('one of two lists fails: retry resends only the unsaved one; cancel reports what was saved', async () => {
    api.put.mockImplementation(async (url, body) => {
      if (url === '/persons/103/children/order') throw new Error('Network Error')
      return echo(url, body)
    })
    mountPanel()
    await down(0, 0).trigger('click')
    await down(1, 0).trigger('click')
    await saveBtn().trigger('click')
    await flushPromises()
    expect(api.put.mock.calls.map(([u]) => u)).toEqual(['/persons/96/children/order', '/persons/103/children/order'])
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    await wrapper.find('.order__retry').trigger('click')
    await flushPromises()
    expect(api.put.mock.calls.map(([u]) => u).slice(2)).toEqual(['/persons/103/children/order'])
    // Still failing: the user gives up; the first list was saved.
    await wrapper.find('.order__cancel').trigger('click')
    expect(wrapper.emitted('close')).toEqual([[{ saved: true }]])
  })

  it('Esc and «Отмена» close', async () => {
    mountPanel()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toEqual([[{ saved: false }]])
    await wrapper.find('.order__cancel').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(2)
  })
})
