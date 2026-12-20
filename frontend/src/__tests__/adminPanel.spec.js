import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

import api from '../api'
import appI18n from '../i18n/index.js'
import { useTreeStore } from '../stores/tree'
import AdminPanel from '../views/AdminPanel.vue'

let wrapper
let copies
async function panel() {
  wrapper = mount(AdminPanel, { global: { plugins: [appI18n] } })
  await flushPromises()
  return wrapper
}
const restore = () => wrapper.find('.backup-list .btn-danger')

beforeEach(() => {
  setActivePinia(createPinia())
  appI18n.global.locale.value = 'ru'
  copies = [{ name: 'backup_1.sql', size: 2048, created_at: '2026-12-20 10:00:00' }]
  api.get.mockReset().mockImplementation(async (url) => ({ data: url === '/admin/backups' ? copies : [] }))
  api.post.mockReset()
  vi.stubGlobal('confirm', vi.fn(() => true))
})
afterEach(() => { wrapper?.unmount(); vi.unstubAllGlobals() })

describe('AdminPanel: restore', () => {
  it('warns, restores, names the copy of the previous state and drops what was loaded', async () => {
    const tree = useTreeStore()
    tree.persons = [{ id: 1, name: 'Old' }]
    let done
    api.post.mockReturnValue(new Promise((r) => { done = r }))
    await panel()
    await restore().trigger('click')
    expect(confirm.mock.calls[0][0]).toContain('2026-12-20 10:00:00')
    expect(api.post).toHaveBeenCalledWith('/admin/restore/backup_1.sql')
    expect(wrapper.findAll('button').every((b) => b.attributes('disabled') !== undefined)).toBe(true)
    copies = [{ name: 'before_restore_2.sql', size: 1, created_at: 'x' }, ...copies]
    done({ data: { safety_backup: 'before_restore_2.sql' } })
    await flushPromises()
    expect(wrapper.find('.success-msg').text()).toContain('before_restore_2.sql')
    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
    expect(tree.persons).toEqual([])
    expect(restore().attributes('disabled')).toBeUndefined()
  })

  it('does nothing when not confirmed', async () => {
    confirm.mockReturnValue(false)
    await panel()
    await restore().trigger('click')
    expect(api.post).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: 422, data: { reason: 'incomplete' } }, 'Копия неполная'],
    [{ status: 409, data: { reason: 'busy' } }, 'Попробуйте через минуту'],
    [{ status: 500, data: { reason: 'failed', error: 'restore failed' } }, 'База не изменилась'],
    [{ status: 500, data: { reason: 'unknown' } }, 'Неизвестно, восстановилась ли база'],
    [{ status: 502, data: '<html>' }, 'Неизвестно, восстановилась ли база'],
    [undefined, 'Неизвестно, восстановилась ли база'],
  ])('explains a failure: %o', async (response, text) => {
    api.post.mockRejectedValue({ response })
    await panel()
    api.get.mockRejectedValue(new Error('net')) // the list fails as well
    await restore().trigger('click')
    await flushPromises()
    expect(wrapper.find('.error-msg').text()).toContain(text)
    expect(wrapper.find('.success-msg').exists()).toBe(false)
  })
})
