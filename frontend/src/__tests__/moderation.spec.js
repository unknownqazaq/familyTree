import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { editRows, longDate, splitDiff, userLabel } from '../utils/moderation'
import { useAuthStore } from '../stores/auth'
import { useModerationStore } from '../stores/moderation'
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
async function page(path = '/moderation') {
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
    expect(w.find('[role=status]').text()).toBe('')
    expect(w.find('[role=alert]').text()).toBe('Could not load the queue')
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
