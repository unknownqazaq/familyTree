import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { useTreeStore } from '../stores/tree'
import SearchBar from '../components/SearchBar.vue'

let pinia
let store
const i18n = () => createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })

function mountBar(props = {}) {
  return mount(SearchBar, { props, global: { plugins: [pinia, i18n()] } })
}

beforeEach(() => {
  vi.useFakeTimers()
  pinia = createPinia()
  setActivePinia(pinia)
  store = useTreeStore()
  store.searchPersons = vi.fn(async () => [{ id: 1, name: 'Сеңге' }])
})
afterEach(() => vi.useRealTimers())

describe('SearchBar', () => {
  it('shows the alternative name next to the name', async () => {
    store.searchPersons = vi.fn(async () => [{ id: 1, name: 'Сақаба', alt_name: 'Шаңия' }])
    const w = mountBar()
    await w.find('input').setValue('Са')
    await vi.advanceTimersByTimeAsync(300)
    expect(w.find('.search-item').text()).toBe('Сақаба (Шаңия)')
  })

  it('shows modelValue and follows changes', async () => {
    const w = mountBar({ modelValue: 'Сеңге' })
    expect(w.find('input').element.value).toBe('Сеңге')
    await w.setProps({ modelValue: 'Дауыл' })
    expect(w.find('input').element.value).toBe('Дауыл')
  })

  it('emits update:modelValue on typing', async () => {
    const w = mountBar({ modelValue: '' })
    await w.find('input').setValue('Қар')
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['Қар'])
  })

  it('emits update:modelValue on select', async () => {
    const w = mountBar({ modelValue: '' })
    await w.find('input').setValue('Се')
    await vi.advanceTimersByTimeAsync(300)
    await w.find('.search-item').trigger('click')
    expect(w.emitted('select')[0][0]).toMatchObject({ id: 1 })
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['Сеңге'])
  })

  it('without modelValue keeps local text', async () => {
    const w = mountBar()
    await w.find('input').setValue('Қар')
    expect(w.find('input').element.value).toBe('Қар')
  })

  it('ignores a superseded search', async () => {
    store.searchPersons = vi.fn(async () => null)
    const w = mountBar()
    await w.find('input').setValue('Се')
    await vi.advanceTimersByTimeAsync(300)
    expect(w.find('.search-results').exists()).toBe(false)
  })

  it('closes the results when modelValue changes from outside', async () => {
    const w = mountBar({ modelValue: '' })
    await w.find('input').setValue('Се')
    await vi.advanceTimersByTimeAsync(300)
    expect(w.find('.search-results').exists()).toBe(true)
    await w.setProps({ modelValue: 'Дауыл' })
    expect(w.find('.search-results').exists()).toBe(false)
  })

  it('drops a pending search when modelValue changes from outside', async () => {
    const w = mountBar({ modelValue: '' })
    await w.find('input').setValue('Се')
    await w.setProps({ modelValue: 'Дауыл' })
    await vi.advanceTimersByTimeAsync(300)
    expect(store.searchPersons).not.toHaveBeenCalled()
    expect(w.find('.search-results').exists()).toBe(false)
  })

  it('drops an in-flight answer after an outside change', async () => {
    let resolve
    store.searchPersons = vi.fn(() => new Promise((r) => (resolve = r)))
    const w = mountBar({ modelValue: '' })
    await w.find('input').setValue('Се')
    await vi.advanceTimersByTimeAsync(300)
    await w.setProps({ modelValue: 'Дауыл' })
    resolve([{ id: 1, name: 'Сеңге' }])
    await vi.advanceTimersByTimeAsync(0)
    expect(w.find('.search-results').exists()).toBe(false)
  })

  it('clears the debounce timer on unmount', async () => {
    const w = mountBar()
    await w.find('input').setValue('Се')
    w.unmount()
    await vi.advanceTimersByTimeAsync(300)
    expect(store.searchPersons).not.toHaveBeenCalled()
  })

  it('label names the input, else the placeholder does', () => {
    expect(mountBar({ placeholder: 'Имя' }).find('input').attributes('aria-label')).toBe('Имя')
    expect(mountBar({ placeholder: 'Имя', label: 'Первый человек' }).find('input').attributes('aria-label')).toBe('Первый человек')
  })
})
