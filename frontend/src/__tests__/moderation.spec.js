import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { editRows, longDate, splitDiff, userLabel } from '../utils/moderation'
import { useAuthStore } from '../stores/auth'
import { useModerationStore } from '../stores/moderation'
import { useRequestsStore } from '../stores/requests'
import { useTreeStore } from '../stores/tree'
import ModerationView from '../views/ModerationView.vue'
import ModerationNote from '../components/moderation/ModerationNote.vue'
import api from '../api'

vi.mock('../api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() } }))

const i18n = () => createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })
const t = i18n().global.t

describe('splitDiff', () => {
  it('finds the changed middle', () => {
    expect(splitDiff('Жақып бай', 'Жақып би')).toEqual({ head: 'Жақып б', before: 'ай', after: 'и', tail: '' })
    expect(splitDiff('abcXdef', 'abcYYdef')).toEqual({ head: 'abc', before: 'X', after: 'YY', tail: 'def' })
  })
  it('does not count a repeated letter twice', () => {
    expect(splitDiff('aa', 'aaa')).toEqual({ head: 'aa', before: '', after: 'a', tail: '' })
  })
  it('shortens a long unchanged context', () => {
    const d = splitDiff('a'.repeat(500) + 'X' + 'b'.repeat(500), 'a'.repeat(500) + 'Y' + 'b'.repeat(500))
    expect(d).toEqual({ head: '…' + 'a'.repeat(60), before: 'X', after: 'Y', tail: 'b'.repeat(60) + '…' })
  })
  it('keeps emoji whole', () => {
    expect(splitDiff('😀', '😁')).toEqual({ head: '', before: '😀', after: '😁', tail: '' })
  })
})

describe('editRows', () => {
  const base = { kind: 'person', gender: 'm' }
  it('joins kind and gender into one row', () => {
    const rows = editRows(t, { ...base, kind: 'wife', gender: 'f', changed: ['kind', 'gender'], before: base })
    expect(rows).toEqual([{ field: 'role', label: 'Son, daughter or wife', before: 'son', after: 'wife', text: false }])
  })
  it('names a deleted father from the snapshot', () => {
    const [row] = editRows(t, { ...base, changed: ['parent_id'], before: { ...base, parent_id: 5, parent_name: 'Сеңге' }, before_parent: null, parent: { id: 6, name: 'Абақ' } })
    expect([row.before, row.after]).toEqual(['Сеңге (deleted)', 'Абақ'])
  })
})

describe('labels', () => {
  it('falls back to the user number, never anything else', () => {
    expect(userLabel(t, { id: 12, name: '' })).toBe('User No. 12')
    expect(userLabel(t, null)).toBe('')
  })
  it('survives a broken date', () => {
    expect(longDate(undefined, 'ru')).toBe('')
    expect(longDate('2026-12-20T10:00:00Z', 'en')).toContain('2026')
  })
})

const PENDING = {
  id: 10, name: 'Сақаба', parent_id: 4, kind: 'person', gender: 'm', access: 'public', status: 'pending', updated_at: 'v1',
  created_at: '2026-12-20T10:00:00Z', father: { id: 4, name: 'Сеңге' }, generation: 4, children_count: 0,
  path: [{ id: 2, name: 'Орта жүз' }, { id: 4, name: 'Сеңге' }], hidden_ancestor: null, namesakes: [], creator: { id: 7, name: 'Асан' }, history: 'h',
}
const EDIT = {
  ...PENDING, id: 20, name: 'New', status: 'published', changed: ['name', 'history'], before: { name: 'Old', history: 'old' }, history: '',
  editor: { id: 7, name: '' }, edited_at: '2026-12-20T10:00:00Z', revert_blocked: '',
}

let wrapper
let server
async function page(path = '/moderation?tab=pending') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/moderation', component: ModerationView }, { path: '/:x(.*)*', component: { template: '<i/>' } }] })
  await router.push(path)
  wrapper = mount(ModerationView, { global: { plugins: [i18n(), router] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}
const btn = (w, text) => w.findAll('button').find((b) => b.text() === text)

beforeEach(() => {
  setActivePinia(createPinia())
  useAuthStore().user = { id: 1, role: 'staff' }
  server = { pending: [PENDING], edits: [EDIT], counts: null }
  api.get.mockReset().mockImplementation(async (url) => {
    if (url === '/admin/moderation/counts') return { data: server.counts || { pending: server.pending.length, edits: server.edits.length } }
    return { data: url === '/admin/edits' ? server.edits : server.pending }
  })
  api.put.mockReset().mockImplementation(async () => { server.pending = []; server.edits = []; return { data: {} } })
})
afterEach(() => { wrapper?.unmount(); wrapper = null })

describe('moderation page', () => {
  it('shows whose child it is, the line, who added it and the filled fields', async () => {
    const text = (await page()).text()
    for (const s of ['Сақаба', 'son of Сеңге · Generation 4 · no children', 'Орта жүз › Сеңге', 'Added by: Асан', 'History']) expect(text).toContain(s)
    expect(text).not.toContain('Designation')
    expect(wrapper.find('.mod-card__warnings').exists()).toBe(false)
  })

  it('warns about a hidden ancestor, a namesake and a missing father', async () => {
    server.pending = [
      { ...PENDING, hidden_ancestor: { id: 3, name: 'Күн', kind: 'wife', access: 'public', status: 'pending' }, namesakes: [{ id: 9, name: 'Сақаба' }] },
      { ...PENDING, id: 11, parent_id: null, father: null, path: [] },
    ]
    const w = (await page()).findAll('.mod-card__warnings').map((x) => x.text())
    expect(w[0]).toContain('“Күн”, higher in the line, is not published yet')
    expect(w[0]).toContain('Сеңге already has a child named Сақаба')
    expect(w[1]).toContain('separate root')
  })

  it('publishes the version that was shown and says so', async () => {
    const w = await page()
    await btn(w, 'Publish').trigger('click')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/admin/publish/10', { version: 'v1' })
    expect(w.find('[role=status]').text()).toBe('Published: Сақаба')
    expect(w.findAll('.mod-card')).toHaveLength(0)
    expect(document.activeElement).toBe(w.find('h1').element)
  })

  it('asks for a reason before rejecting; Cancel sends nothing', async () => {
    const w = await page()
    await btn(w, 'Reject').trigger('click')
    expect(api.put).not.toHaveBeenCalled()
    await btn(w, 'Cancel').trigger('click')
    expect(w.find('textarea').exists()).toBe(false)
    await btn(w, 'Reject').trigger('click')
    await w.find('textarea').setValue('  дубль ')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/admin/reject/10', { version: 'v1', note: 'дубль' })
  })

  it('a changed record is shown again, not decided', async () => {
    const w = await page()
    api.put.mockImplementation(async () => {
      server.pending = [{ ...PENDING, name: 'Сақаба 2', updated_at: 'v2' }]
      throw { response: { status: 409, data: { error: 'person changed' } } }
    })
    await btn(w, 'Publish').trigger('click')
    await flushPromises()
    expect(w.find('.mod-card__name').text()).toBe('Сақаба 2')
    expect(w.find('[role=alert]').text()).toContain('just changed')
    await btn(w, 'Publish').trigger('click')
    expect(api.put).toHaveBeenLastCalledWith('/admin/publish/10', { version: 'v2' })
  })

  it('says when someone else has already decided', async () => {
    const w = await page()
    api.put.mockImplementation(async () => { server.pending = []; throw { response: { status: 409 } } })
    await btn(w, 'Publish').trigger('click')
    await flushPromises()
    expect(w.find('[role=status]').text()).toContain('no longer in the queue')
  })

  it('keeps the card when the server fails', async () => {
    const w = await page()
    api.put.mockRejectedValue({ response: { status: 500 } })
    await btn(w, 'Publish').trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('Could not publish')
    expect(btn(w, 'Publish').attributes('disabled')).toBeUndefined()
  })

  it('shows an edit as «was → now» and restores it', async () => {
    const w = await page('/moderation?tab=edits')
    const rows = w.findAll('.diff__row').map((r) => r.text())
    expect(rows[0]).toMatch(/Name.*Was.*Old.*Now.*New/)
    expect(rows[1]).toMatch(/History.*old.*empty/)
    expect(w.text()).toContain('Edited by: User No. 7')
    await btn(w, 'Restore as it was').trigger('click')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/admin/edits/20/revert', { version: 'v1' })
  })

  it('an answer that comes in another tab is said there', async () => {
    const w = await page()
    const answer = async (put, from, label) => {
      const gate = later()
      api.put.mockImplementation(async () => { await gate.p; return put() })
      await w.vm.$router.push(`/moderation?tab=${from}`)
      await flushPromises()
      await btn(w, label).trigger('click')
      await w.vm.$router.push('/moderation?tab=deletions')
      await flushPromises()
      gate.done()
      await flushPromises()
      return w.find('.notice').text()
    }
    expect(await answer(() => ({ data: {} }), 'pending', 'Publish')).toBe('Published: Сақаба')
    expect(await answer(() => { throw { response: { status: 409 } } }, 'pending', 'Publish')).toBe('Сақаба. This record has just changed. Check it again.')
    expect(await answer(() => { throw { response: { status: 500 } } }, 'edits', 'Accept')).toBe('New. Could not accept the edit')
  })

  it('explains why an old version cannot come back', async () => {
    server.edits = [{ ...EDIT, revert_blocked: 'parent_deleted' }]
    const w = await page('/moderation?tab=edits')
    expect(btn(w, 'Restore as it was').attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('has been deleted')
    await btn(w, 'Accept').trigger('click')
    expect(api.put).toHaveBeenCalledWith('/admin/edits/20/accept', { version: 'v1' })
  })

  it('a failed load offers a retry instead of «nothing to check»', async () => {
    const ok = api.get.getMockImplementation()
    api.get.mockRejectedValue(new Error('net'))
    const w = await page()
    expect(w.text()).not.toContain('No new records')
    api.get.mockImplementation(ok)
    await btn(w, 'Retry').trigger('click')
    await flushPromises()
    expect(w.findAll('.mod-card')).toHaveLength(1)
  })

  it('says when only a part of the queue is shown', async () => {
    server.counts = { pending: 250, edits: 0 }
    expect((await page()).text()).toContain('Showing the first 1 of 250')
  })
})

describe('requests to delete', () => {
  const DELETION = { ...PENDING, id: 30, name: 'Құсайын', status: 'published', children_count: 2, has_wives: false, requester: { id: 7, name: 'Асан' }, requested_at: '2026-12-20T10:00:00Z' }
  let deletions
  beforeEach(() => {
    deletions = [DELETION]
    const rest = api.get.getMockImplementation()
    api.get.mockImplementation(async (url) => (url === '/admin/deletions' ? { data: deletions } : rest(url)))
    vi.stubGlobal('confirm', vi.fn(() => true))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('says who asks and what happens to the children; deletes only after a second question', async () => {
    const w = await page('/moderation?tab=deletions')
    expect(w.text()).toContain('Асан asks to delete')
    expect(w.find('.mod-card__warnings').text()).toContain('2 children will be left without a parent')
    confirm.mockReturnValueOnce(false)
    await btn(w, 'Delete').trigger('click')
    expect(api.put).not.toHaveBeenCalled()
    api.put.mockImplementation(async () => { deletions = []; return { data: {} } })
    await btn(w, 'Delete').trigger('click')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/admin/deletions/30/approve', { version: 'v1', children: 2 })
    expect(w.find('[role=status]').text()).toBe('Deleted: Құсайын')
    expect(w.text()).toContain('Nobody asks to delete anything')
  })

  it('keeps the record with a reason', async () => {
    const w = await page('/moderation?tab=deletions')
    await btn(w, 'Keep').trigger('click')
    await w.find('textarea').setValue('есть в книге')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/admin/deletions/30/refuse', { version: 'v1', note: 'есть в книге' })
  })

  it('wives block the deletion', async () => {
    deletions = [{ ...DELETION, has_wives: true }]
    const w = await page('/moderation?tab=deletions')
    expect(btn(w, 'Delete').attributes('disabled')).toBeDefined()
    expect(w.find('.mod-card__warnings').text()).toContain('wives')
  })
})

const later = () => { let done; const p = new Promise((r) => { done = r }); return { p, done } }

describe('moderation page under load', () => {
  it('names the role and the mother', async () => {
    server.pending = [{ ...PENDING, gender: 'f', mother: { id: 8, name: 'Күн' } }]
    const w = await page()
    expect(w.find('.mod-card__role').text()).toBe('daughter')
    expect(w.find('.mod-card__meta').text()).toMatch(/^mother: Күн · daughter of Сеңге/)
  })

  it('does not pull the focus out of a reason being typed', async () => {
    const other = { ...PENDING, id: 11, name: 'Бір' }
    server.pending = [PENDING, other]
    const w = await page()
    const gate = later()
    api.put.mockResolvedValue({ data: {} })
    api.get.mockImplementation(async (url) => { if (url === '/admin/pending') { await gate.p; return { data: [other] } } return { data: { pending: 1, edits: 0 } } })
    await btn(w, 'Publish').trigger('click')
    await flushPromises()
    await btn(w, 'Reject').trigger('click')
    const area = w.find('textarea').element
    expect(document.activeElement).toBe(area)
    gate.done()
    await flushPromises()
    expect(document.activeElement).toBe(area)
  })

  it('does not say «gone» when the list could not be read again', async () => {
    const w = await page()
    api.put.mockRejectedValue({ response: { status: 409 } })
    api.get.mockRejectedValue(new Error('net'))
    await btn(w, 'Publish').trigger('click')
    await flushPromises()
    expect(w.find('[role=status]').text()).toBe('Сақаба. This record has just changed. Check it again.')
    expect(w.find('[role=alert]').text()).toBe('Could not load the queue')
  })

  it('a tab switch while the list is read again does not lose the refusal', async () => {
    const w = await page()
    const slow = later()
    const rest = api.get.getMockImplementation()
    api.put.mockRejectedValue({ response: { status: 409, data: { error: 'person changed' } } })
    api.get.mockImplementation(async (url) => { if (url === '/admin/pending') await slow.p; return rest(url) })
    await btn(w, 'Publish').trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toContain('just changed')
    await w.vm.$router.push('/moderation?tab=deletions')
    await flushPromises()
    expect(w.find('.notice').text()).toBe('Сақаба. This record has just changed. Check it again.')
    slow.done()
    await flushPromises()
    expect(w.find('.notice').text()).toBe('Сақаба. This record has just changed. Check it again.')
  })

  it('leave and return before the answer: an old tab says the refusal too', async () => {
    const w = await page()
    const answer = later()
    const slow = later()
    const rest = api.get.getMockImplementation()
    api.put.mockImplementation(async () => { await answer.p; throw { response: { status: 409 } } })
    await btn(w, 'Publish').trigger('click')
    await w.vm.$router.push('/moderation?tab=edits')
    await flushPromises()
    api.get.mockImplementation(async (url) => { if (url === '/admin/pending') await slow.p; return rest(url) })
    await w.vm.$router.push('/moderation?tab=pending')
    await flushPromises()
    answer.done()
    await flushPromises()
    expect(w.find('.notice').text()).toBe('Сақаба. This record has just changed. Check it again.')
    server.pending = []
    slow.done()
    await flushPromises()
    expect(w.find('.notice').text()).toContain('no longer in the queue')
  })

  it('a late answer does not bring an accepted card back', async () => {
    const second = { ...EDIT, id: 21, name: 'Second' }
    server.edits = [EDIT, second]
    const w = await page('/moderation?tab=edits')
    const slow = later()
    const lists = [async () => { await slow.p; return { data: [EDIT, second] } }, async () => ({ data: [EDIT] })]
    api.get.mockImplementation(async (url) => (url === '/admin/edits' ? lists.shift()() : { data: { pending: 0, edits: 1 } }))
    api.put.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValue({ data: {} })
    await btn(w, 'Accept').trigger('click')
    await flushPromises()
    await w.findAll('.mod-card')[1].findAll('button').find((b) => b.text() === 'Accept').trigger('click')
    await flushPromises()
    slow.done()
    await flushPromises()
    expect(w.findAll('.mod-card__name').map((x) => x.text())).toEqual(['New'])
  })

  it('closes the reason form when restoring has become impossible', async () => {
    const w = await page('/moderation?tab=edits')
    await btn(w, 'Restore as it was').trigger('click')
    api.put.mockImplementation(async () => {
      server.edits = [{ ...EDIT, revert_blocked: 'parent_deleted' }]
      throw { response: { status: 409, data: { error: 'cannot revert', reason: 'parent_deleted' } } }
    })
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('textarea').exists()).toBe(false)
    expect(btn(w, 'Accept').exists()).toBe(true)
  })
})

describe('requests', () => {
  const FATHER = { parent_id: 4, parent_name: 'Сақаба', parent_kind: 'person', parent_gender: 'm' }
  const state = (name) => ({ name, gender: 'm', kind: 'person', ...FATHER, sort_order: null, status: '', note: null })
  const child = (id, name, extra = {}) => ({
    id, action: 'add', family_id: 4, family_name: 'Сақаба', person_id: 50 + id, before: null, after: state(name), result: null,
    now: null, texts: {}, warnings: [], children_count: 0, blocked: '', needs: [], ...extra,
  })
  const REQUEST = {
    id: 40, family_id: 4, family_name: 'Сақаба', source: null, status: 'open', note: null, created_at: '2026-12-20T10:00:00Z', seen: true,
    author: { id: 7, name: 'Асан' }, generation: 3, path: [], version: 'r1', items: [child(1, 'Ерболат'), child(2, 'Рахым')],
  }
  const OTHER = { ...REQUEST, id: 41, family_name: 'Қасен', version: 'o1', items: [child(3, 'Серік')] }
  let requests
  beforeEach(() => {
    requests = [REQUEST, OTHER]
    const rest = api.get.getMockImplementation()
    api.get.mockImplementation(async (url) => {
      if (url === '/admin/requests') return { data: requests }
      if (url === '/admin/moderation/counts') return { data: { requests: requests.length, pending: 1, edits: 1, deletions: 1 } }
      return rest(url)
    })
    api.put.mockReset()
  })
  const refuse = (status, error, next) => api.put.mockImplementation(async () => {
    if (next) requests = next
    throw { response: { status, data: { error } } }
  })
  const cards = () => wrapper.findAll('h2').map((x) => x.text())
  const accept = (n = 0) => wrapper.findAll('button').filter((b) => b.text().startsWith('Accept'))[n]
  const open = () => page('/moderation')

  it('is the first tab and the default one; the others keep their addresses', async () => {
    const w = await open()
    expect(cards()).toEqual(['Family: Сақаба', 'Family: Қасен'])
    const tabs = w.findAll('.tab')
    expect(tabs.map((x) => x.text().replace(/\s+/g, ' '))).toEqual(['Requests 2', 'New 1', 'Edits 1', 'Deletions 1'])
    expect(tabs.map((x) => x.attributes('href'))).toEqual(['/moderation', '/moderation?tab=pending', '/moderation?tab=edits', '/moderation?tab=deletions'])
    expect(tabs[0].attributes('aria-current')).toBe('page')
    expect(useModerationStore().total).toBe(5)
  })

  it('sends what was ticked with the version of the card; the card goes and the result is said', async () => {
    const w = await open()
    await w.findAll('input[type=checkbox]')[1].setValue(false)
    await w.find('textarea').setValue('Рахым есть')
    api.put.mockImplementation(async () => { requests = [OTHER]; return { data: { status: 'partial' } } })
    accept().element.focus()
    await accept().trigger('click')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/admin/requests/40', { version: 'r1', accept: [1], note: 'Рахым есть' })
    expect(w.find('.notice').text()).toBe('Accepted in part. Family: Сақаба')
    expect(cards()).toEqual(['Family: Қасен'])
    expect(document.activeElement).toBe(w.find('h2').element)
  })

  it('declining everything sends an empty list', async () => {
    const w = await open()
    api.put.mockImplementation(async () => { requests = []; return { data: { status: 'declined' } } })
    await btn(w, 'Decline all').trigger('click')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/admin/requests/40', { version: 'r1', accept: [] })
    expect(w.find('.notice').text()).toBe('Declined. Family: Сақаба')
    expect(w.text()).toContain('No requests to check')
  })

  it('a changed request is read again; the answer being typed stays', async () => {
    const w = await open()
    await w.find('textarea').setValue('Жауап')
    refuse(409, 'request changed', [{ ...REQUEST, version: 'r2', items: [REQUEST.items[0]] }, OTHER])
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('This request has changed. Check it again.')
    expect(w.find('textarea').element.value).toBe('Жауап')
    await accept().trigger('click')
    expect(api.put).toHaveBeenLastCalledWith('/admin/requests/40', { version: 'r2', accept: [1], note: 'Жауап' })
  })

  it('a queue that cannot be read again does not lose the answer', async () => {
    const w = await open()
    await w.find('textarea').setValue('Жауап')
    refuse(409, 'request changed')
    const ok = api.get.getMockImplementation()
    api.get.mockRejectedValue(new Error('net'))
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('Could not load the queue')
    api.get.mockImplementation(ok)
    await btn(w, 'Retry').trigger('click')
    await flushPromises()
    expect(w.find('textarea').element.value).toBe('Жауап')
    expect(w.find('[role=alert]').text()).toBe('This request has changed. Check it again.')
  })

  it('decided or withdrawn in the meantime', async () => {
    const w = await open()
    accept().element.focus()
    refuse(409, 'request changed', [OTHER])
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('.notice').text()).toBe('The request is no longer in the queue: it was decided or withdrawn. Family: Сақаба')
    expect(document.activeElement).toBe(w.find('h2').element)
    refuse(404, 'request not found', [])
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('.notice').text()).toBe('There is no such request any more. Family: Қасен')
  })

  it('a selection that makes a loop: said in words, the ticks stay', async () => {
    const w = await open()
    await w.findAll('input[type=checkbox]')[0].setValue(false)
    refuse(400, 'bad selection')
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toContain('cannot be accepted together')
    expect(w.findAll('input[type=checkbox]').map((x) => x.element.checked)).toEqual([false, true, true])
    expect(api.get.mock.calls.filter(([url]) => url === '/admin/requests')).toHaveLength(2)
  })

  it('a long answer and a broken server have sentences of their own', async () => {
    const w = await open()
    refuse(400, 'note too long')
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toContain('500')
    refuse(500, 'failed')
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('Could not save the decision. Try again.')
    expect(cards()).toHaveLength(2)
  })

  it('is sent once', async () => {
    await open()
    const gate = later()
    api.put.mockImplementation(async () => { await gate.p; return { data: { status: 'accepted' } } })
    await accept().trigger('click')
    expect(accept(1).attributes('disabled')).toBeDefined()
    accept().element.click()
    wrapper.findComponent({ name: 'RequestCard' }).vm.$emit('decide', { accept: [1], note: '' })
    expect(api.put).toHaveBeenCalledTimes(1)
    gate.done()
    await flushPromises()
  })

  it('reads the open tree again, and the number of answers when the author is the moderator', async () => {
    useAuthStore().token = 'x'
    await open()
    const tree = useTreeStore()
    tree.persons = [{ id: 4, name: 'Сақаба' }]
    tree.refreshChildren = vi.fn(async () => {})
    const mine = useRequestsStore()
    mine.loadUnseen = vi.fn()
    api.put.mockResolvedValue({ data: { status: 'accepted' } })
    await accept().trigger('click')
    await flushPromises()
    expect(tree.refreshChildren).toHaveBeenCalledWith([4])
    expect(mine.loadUnseen).not.toHaveBeenCalled()
    requests = [{ ...REQUEST, author: { id: 1, name: 'Мен' } }]
    wrapper.unmount()
    await open()
    await accept().trigger('click')
    await flushPromises()
    expect(mine.loadUnseen).toHaveBeenCalledTimes(1)
  })

  const go = async (tab) => { await wrapper.vm.$router.push(`/moderation${tab ? `?tab=${tab}` : ''}`); await flushPromises() }

  it('an answer that comes in another tab is said there; the typed text is kept', async () => {
    const said = {
      'request changed': [409, 'Family: Сақаба. This request has changed. Check it again.'],
      'bad selection': [400, 'Family: Сақаба. These changes cannot be accepted together'],
      'note too long': [400, 'Family: Сақаба. The answer is longer'],
      'request not found': [404, 'There is no such request any more. Family: Сақаба'],
      failed: [500, 'Family: Сақаба. Could not save the decision'],
    }
    const w = await open()
    await w.find('textarea').setValue('Жауап')
    await w.findAll('input[type=checkbox]')[1].setValue(false)
    for (const [error, [status, text]] of Object.entries(said)) {
      const gate = later()
      api.put.mockImplementation(async () => { await gate.p; throw { response: { status, data: { error } } } })
      await accept().trigger('click')
      await go('pending')
      api.get.mockClear()
      gate.done()
      await flushPromises()
      expect(w.find('.notice').text()).toContain(text)
      expect(api.get).toHaveBeenCalledWith('/admin/moderation/counts')
      await go('')
      expect(w.find('textarea').element.value).toBe('Жауап')
      expect(accept().text()).toBe('Accept 1 of 2')
    }
    const gate = later()
    api.put.mockImplementation(async () => { await gate.p; return { data: { status: 'partial' } } })
    await accept().trigger('click')
    await go('pending')
    gate.done()
    await flushPromises()
    expect(w.find('.notice').text()).toBe('Accepted in part. Family: Сақаба')
    // Decided: nothing of it is left for a request that would come back.
    await go('')
    expect(w.find('textarea').element.value).toBe('')
  })

  /** From now on the queue of requests waits for the gate; the other lists do not. */
  const slowQueue = () => {
    const gate = later()
    const rest = api.get.getMockImplementation()
    api.get.mockImplementation(async (url) => { if (url === '/admin/requests') await gate.p; return rest(url) })
    return gate
  }

  it.each([
    [500, 'failed', 'Could not save the decision. Try again.'],
    [400, 'note too long', 'The answer is longer than 500 characters. Shorten it.'],
    [409, 'request changed', 'This request has changed. Check it again.'],
  ])('left and returned while the queue is still loading: %i «%s» is said', async (status, error, text) => {
    const w = await open()
    const answer = later()
    api.put.mockImplementation(async () => { await answer.p; throw { response: { status, data: { error } } } })
    await accept().trigger('click')
    await go('pending')
    const queue = slowQueue()
    await go('')
    expect(cards()).toEqual([])
    answer.done()
    await flushPromises()
    expect(w.find('.notice').text()).toBe(`Family: Сақаба. ${text}`)
    queue.done()
    await flushPromises()
    // The card has come: it says so itself.
    expect(w.findComponent({ name: 'RequestCard' }).find('[role=alert]').text()).toBe(text)
    expect(w.find('.notice').text()).toBe('')
  })

  it('left and returned while the queue is loading: the request is not in it any more', async () => {
    const w = await open()
    const answer = later()
    api.put.mockImplementation(async () => { await answer.p; throw { response: { status: 409, data: { error: 'request changed' } } } })
    await accept().trigger('click')
    await go('pending')
    const queue = slowQueue()
    await go('')
    answer.done()
    await flushPromises()
    requests = [OTHER]
    queue.done()
    await flushPromises()
    expect(w.find('.notice').text()).toContain('no longer in the queue')
  })

  it('a tab switch while the queue is read again does not lose the refusal', async () => {
    const w = await open()
    refuse(409, 'request changed')
    const queue = slowQueue()
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('This request has changed. Check it again.')
    await go('pending')
    expect(w.find('.notice').text()).toBe('Family: Сақаба. This request has changed. Check it again.')
    queue.done()
    await flushPromises()
    expect(w.find('.notice').text()).toBe('Family: Сақаба. This request has changed. Check it again.')
    // Once read, it is not carried on to every other tab.
    await go('edits')
    expect(w.find('.notice').text()).toBe('')
  })

  it('there and back while the queue is read again: the card says it', async () => {
    const w = await open()
    refuse(409, 'request changed')
    const gate = later()
    const rest = api.get.getMockImplementation()
    api.get.mockImplementation(async (url) => { await gate.p; return rest(url) })
    await accept().trigger('click')
    await flushPromises()
    await go('pending')
    await go('')
    gate.done()
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('This request has changed. Check it again.')
  })

  it('the queue could not be read again and the request is gone after a retry', async () => {
    const w = await open()
    refuse(409, 'request changed', [OTHER])
    const ok = api.get.getMockImplementation()
    api.get.mockRejectedValue(new Error('net'))
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('.notice').text()).toBe('Family: Сақаба. This request has changed. Check it again.')
    api.get.mockImplementation(ok)
    await btn(w, 'Retry').trigger('click')
    await flushPromises()
    expect(w.find('.notice').text()).toContain('no longer in the queue')
  })

  it('drafts are kept over the tabs by request, not for another account', async () => {
    useAuthStore().token = 'x'
    const w = await open()
    await w.findAll('textarea')[1].setValue('Екінші')
    await w.findAll('input[type=checkbox]')[0].setValue(false)
    await go('edits')
    requests = [OTHER, { ...REQUEST, version: 'r2', items: [REQUEST.items[0], child(2, 'Рахымжан')] }]
    await go('')
    expect(w.findAll('textarea').map((x) => x.element.value)).toEqual(['Екінші', ''])
    expect(w.findAll('input[type=checkbox]').map((x) => x.element.checked)).toEqual([true, false, false])
    expect(w.text()).toContain('Changed while you were looking')
    useAuthStore().token = 'y'
    await flushPromises()
    expect(w.findAll('textarea').map((x) => x.element.value)).toEqual(['', ''])
  })

  it('says «accepted» when all on the card was', async () => {
    requests = [{ ...REQUEST, items: [child(1, 'Ерболат', { blocked: 'parent_gone' }), child(2, 'Ерболат', { action: 'delete', person_id: 51, before: state('Ерболат'), after: null })] }]
    const w = await open()
    expect(accept().text()).toBe('Accept 1 of 1')
    api.put.mockResolvedValue({ data: { status: 'partial' } })
    await accept().trigger('click')
    await flushPromises()
    expect(w.find('.notice').text()).toBe('Accepted. Family: Сақаба')
  })

  it('a late answer after another account has signed in is dropped', async () => {
    useAuthStore().token = 'x'
    const w = await open()
    const tree = useTreeStore()
    const gate = later()
    api.put.mockImplementation(async () => { await gate.p; return { data: { status: 'accepted' } } })
    await accept().trigger('click')
    useAuthStore().token = 'y'
    await flushPromises()
    tree.persons = [{ id: 4, name: 'Сақаба' }]
    tree.refreshChildren = vi.fn(async () => {})
    gate.done()
    await flushPromises()
    expect(tree.refreshChildren).not.toHaveBeenCalled()
    expect(w.find('.notice').text()).toBe('')
    expect(cards()).toHaveLength(2)
    expect(accept().attributes('disabled')).toBeUndefined()
  })

  it('a late answer after the page was left and another account has signed in is dropped', async () => {
    useAuthStore().token = 'x'
    const w = await open()
    const gate = later()
    api.put.mockImplementation(async () => { await gate.p; return { data: { status: 'accepted' } } })
    await accept().trigger('click')
    w.unmount()
    wrapper = null
    useAuthStore().token = 'y'
    const tree = useTreeStore()
    tree.persons = [{ id: 4, name: 'Сақаба' }]
    tree.refreshChildren = vi.fn(async () => {})
    gate.done()
    await flushPromises()
    expect(tree.refreshChildren).not.toHaveBeenCalled()
  })

  it('a late answer after the page was left refreshes the tree and touches nothing else', async () => {
    const w = await open()
    const tree = useTreeStore()
    tree.persons = [{ id: 4, name: 'Сақаба' }]
    tree.refreshChildren = vi.fn(async () => {})
    const gate = later()
    api.put.mockImplementation(async () => { await gate.p; return { data: { status: 'accepted' } } })
    await accept().trigger('click')
    w.unmount()
    api.get.mockClear()
    gate.done()
    await flushPromises()
    expect(tree.refreshChildren).toHaveBeenCalledWith([4])
    expect(api.get.mock.calls.map(([url]) => url)).not.toContain('/admin/requests')
    wrapper = null
  })
})

describe('moderation counts', () => {
  it('are asked only for staff and dropped on logout', async () => {
    const auth = useAuthStore()
    const store = useModerationStore()
    auth.user = { id: 1, role: 'user' }
    await store.loadCounts()
    expect(api.get).not.toHaveBeenCalled()
    auth.user = { id: 1, role: 'admin' }
    auth.token = 'x'
    await store.loadCounts()
    expect(store.total).toBe(2)
    auth.token = null
    expect(store.total).toBe(0)
  })
})

describe('ModerationNote', () => {
  const note = (person) => mount(ModerationNote, { props: { person }, global: { plugins: [i18n()] } })
  it('shows the reason and what to do', () => {
    const text = note({ moderation_note: { action: 'rejected', note: 'дубль' } }).text()
    expect(text).toContain('Reason: дубль')
    expect(text).toContain('Correct it and save')
  })
  it('works without a reason; silent without a note', () => {
    expect(note({ moderation_note: { action: 'reverted', note: null } }).text()).toBe('A moderator restored this record as it was before the edit')
    expect(note({}).find('.mod-note').exists()).toBe(false)
    expect(note(null).find('.mod-note').exists()).toBe(false)
  })
})
