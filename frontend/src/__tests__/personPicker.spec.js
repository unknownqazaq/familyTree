import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'

vi.mock('../api', () => ({ default: { get: vi.fn() } }))

import api from '../api'
import { messages } from '../i18n/index.js'
import PersonPicker from '../components/search/PersonPicker.vue'

const i18n = () => createI18n({ legacy: false, locale: 'ru', fallbackLocale: 'ru', messages })
const SAKABA = { id: 1, name: 'Құсайын', father: { id: 5, name: 'Сақаба' }, generation: 13, path: [{ id: 2, name: 'Алаш' }, { id: 5, name: 'Сақаба' }] }
const ORPHAN = { id: 2, name: 'Құсайын', father: null, generation: null, path: [] }

function mountPicker(props = {}) {
  return mount(PersonPicker, { props, attachTo: document.body, global: { plugins: [createPinia(), i18n()] } })
}
async function type(w, text) {
  await w.find('input').setValue(text)
  await vi.advanceTimersByTimeAsync(250)
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  api.get.mockReset()
  api.get.mockResolvedValue({ data: [SAKABA, ORPHAN], headers: {} })
})
afterEach(() => vi.useRealTimers())

describe('PersonPicker', () => {
  it('shows father and generation for each option', async () => {
    const w = mountPicker()
    await type(w, 'Құсайын')
    const opts = w.findAll('[role="option"]')
    expect(opts).toHaveLength(2)
    expect(opts[0].text()).toContain('сын Сақаба · 13 колено')
    expect(opts[0].text()).toContain('Алаш › Сақаба')
    expect(api.get).toHaveBeenCalledWith('/persons/search', { params: { q: 'Құсайын' } })
  })

  it('does not request under 2 characters', async () => {
    const w = mountPicker()
    await type(w, 'Қ')
    expect(api.get).not.toHaveBeenCalled()
    expect(w.findAll('[role="option"]')).toHaveLength(0)
  })

  it('emits select with the person on click and on Enter', async () => {
    const w = mountPicker()
    await type(w, 'Құсайын')
    await w.findAll('[role="option"]')[0].trigger('click')
    expect(w.emitted('select')[0][0]).toMatchObject({ id: 1 })
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['Құсайын'])

    await type(w, 'Құсайы')
    await w.find('input').trigger('keydown', { key: 'ArrowDown' })
    await w.find('input').trigger('keydown', { key: 'ArrowDown' })
    await w.find('input').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('select')[1][0]).toMatchObject({ id: 2 })
  })

  it('drops a stale answer', async () => {
    let resolveFirst
    api.get.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
    api.get.mockResolvedValueOnce({ data: [ORPHAN], headers: {} })
    const w = mountPicker()
    await type(w, 'Құс')
    await type(w, 'Құсай')
    resolveFirst({ data: [SAKABA], headers: {} })
    await flushPromises()
    const opts = w.findAll('[role="option"]')
    expect(opts).toHaveLength(1)
    expect(w.emitted('select')).toBeUndefined()
    expect(opts[0].text()).not.toContain('Сақаба')
  })

  it('selects a result without father', async () => {
    const w = mountPicker()
    await type(w, 'Құсайын')
    await w.findAll('[role="option"]')[1].trigger('click')
    expect(w.emitted('select')[0][0]).toMatchObject({ id: 2 })
  })

  it('has combobox a11y', async () => {
    const w = mountPicker()
    const input = w.find('input')
    expect(input.attributes('role')).toBe('combobox')
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(input.attributes('aria-controls')).toBeUndefined()
    await type(w, 'Құсайын')
    expect(input.attributes('aria-expanded')).toBe('true')
    const listId = w.find('[role="listbox"]').attributes('id')
    expect(input.attributes('aria-controls')).toBe(listId)
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    await input.trigger('keydown', { key: 'ArrowDown' })
    const optId = w.findAll('[role="option"]')[0].attributes('id')
    expect(input.attributes('aria-activedescendant')).toBe(optId)
    await input.trigger('keydown', { key: 'Escape' })
    expect(input.attributes('aria-expanded')).toBe('false')
  })

  it('follows modelValue set from outside', async () => {
    const w = mountPicker({ modelValue: 'А' })
    await w.setProps({ modelValue: 'Дауыл' })
    expect(w.find('input').element.value).toBe('Дауыл')
  })
})
