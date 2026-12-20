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

const mounted = []
function mountPicker(props = {}) {
  const w = mount(PersonPicker, { props, attachTo: document.body, global: { plugins: [createPinia(), i18n()] } })
  mounted.push(w)
  return w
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
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  vi.useRealTimers()
})

describe('PersonPicker', () => {
  it('shows father and generation for each option', async () => {
    const w = mountPicker()
    await type(w, 'Құсайын')
    const opts = w.findAll('[role="option"]')
    expect(opts).toHaveLength(2)
    expect(opts[0].text()).toContain('отец — Сақаба · 13 колено')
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

  it('keeps the nearest ancestors of a long path, not the root', async () => {
    const path = ['Адам', 'Алаш', 'Жүз', 'Ру', 'Сақаба'].map((name, i) => ({ id: 10 + i, name }))
    api.get.mockResolvedValue({ data: [{ ...SAKABA, path }], headers: {} })
    const w = mountPicker()
    await type(w, 'Құсайын')
    const text = w.find('[role="option"]').text()
    expect(text).toContain('… › Жүз › Ру › Сақаба')
    expect(text).not.toContain('Адам')
  })

  it('prevents the default of a mousedown on the list so its scrollbar does not blur the input', async () => {
    const w = mountPicker()
    await type(w, 'Құсайын')
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    w.find('[role="listbox"]').element.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(w.find('[role="listbox"]').exists()).toBe(true)
  })

  it('shows the alternative name next to the name', async () => {
    api.get.mockResolvedValue({ data: [{ ...ORPHAN, name: 'Сақаба', alt_name: 'Шаңия' }], headers: {} })
    const w = mountPicker()
    await type(w, 'Са')
    expect(w.find('[role="option"] .person-name').text()).toBe('Сақаба (Шаңия)')
  })

  it('without modelValue keeps its own typed text', async () => {
    const w = mountPicker()
    await w.find('input').setValue('Қар')
    expect(w.find('input').element.value).toBe('Қар')
  })

  it('closes the list on blur', async () => {
    const w = mountPicker()
    await type(w, 'Құсайын')
    await w.find('input').trigger('blur')
    expect(w.find('[role="listbox"]').exists()).toBe(false)
  })

  it('closes the list when modelValue changes from outside', async () => {
    const w = mountPicker({ modelValue: '' })
    await type(w, 'Құсайын')
    await w.setProps({ modelValue: 'Дауыл' })
    expect(w.find('[role="listbox"]').exists()).toBe(false)
  })

  it('drops a pending search on an outside change', async () => {
    const w = mountPicker({ modelValue: '' })
    await w.find('input').setValue('Құсайын')
    await w.setProps({ modelValue: 'Дауыл' })
    await vi.advanceTimersByTimeAsync(250)
    expect(api.get).not.toHaveBeenCalled()
  })

  it('clears the debounce timer on unmount', async () => {
    const w = mountPicker()
    await w.find('input').setValue('Құсайын')
    w.unmount()
    await vi.advanceTimersByTimeAsync(250)
    expect(api.get).not.toHaveBeenCalled()
  })

  it('label names the input, else the placeholder does', () => {
    expect(mountPicker({ placeholder: 'Имя' }).find('input').attributes('aria-label')).toBe('Имя')
    expect(mountPicker({ placeholder: 'Имя', label: 'Первый' }).find('input').attributes('aria-label')).toBe('Первый')
  })

  it('ArrowUp from no selection picks the last option, and wraps from the first', async () => {
    const w = mountPicker()
    await type(w, 'Құсайын')
    const input = w.find('input')
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('select')[0][0]).toMatchObject({ id: 2 })
    await type(w, 'Құсайы')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('select')[1][0]).toMatchObject({ id: 2 })
  })

  it('stays closed when the input blurs before the answer arrives', async () => {
    let resolve
    api.get.mockImplementationOnce(() => new Promise((r) => { resolve = r }))
    const w = mountPicker()
    await type(w, 'Құсайын')
    await w.find('input').trigger('blur')
    resolve({ data: [SAKABA], headers: {} })
    await flushPromises()
    expect(w.find('[role="listbox"]').exists()).toBe(false)
  })
})
