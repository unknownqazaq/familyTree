import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import TreePill from '../components/tree/TreePill.vue'

const i18n = () => createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })

const person = (over = {}) => ({ id: 6, name: 'Сақаба', access: 'public', status: 'published', ...over })

const node = (over = {}) => ({
  id: 6,
  label: 'Сақаба',
  depth: 3,
  parentId: 4,
  kind: 'branch',
  childCount: 18,
  hasChildren: true,
  person: person(),
  x: 100,
  y: 56,
  w: 120,
  h: 32,
  ...over,
})

const mountPill = (n = node(), focused = false) =>
  mount(TreePill, { props: { node: n, focused }, global: { plugins: [i18n()] } })

describe('TreePill', () => {
  it('is a button showing the label with the full name as title and node width', () => {
    const w = mountPill()
    const btn = w.find('button')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('type')).toBe('button')
    expect(w.find('.pill__label').text()).toBe('Сақаба')
    expect(btn.attributes('title')).toBe('Сақаба')
    expect(btn.attributes('style')).toContain('width: 120px')
  })

  it('shows the child count when it is known', () => {
    const w = mountPill()
    expect(w.find('.pill__count').text()).toBe('18')
    expect(w.find('.pill__chevron').exists()).toBe(false)
  })

  it('shows a chevron when children exist but are not loaded', () => {
    const w = mountPill(node({ childCount: null, hasChildren: true }))
    expect(w.find('.pill__count').exists()).toBe(false)
    expect(w.find('.pill__chevron').text()).toBe('›')
  })

  it('shows neither count nor chevron for a leaf', () => {
    const w = mountPill(node({ kind: 'leaf', childCount: null, hasChildren: false }))
    expect(w.find('.pill__count').exists()).toBe(false)
    expect(w.find('.pill__chevron').exists()).toBe(false)
  })

  it('shows a zero count for a loaded parent without children', () => {
    const w = mountPill(node({ kind: 'leaf', childCount: 0, hasChildren: false }))
    expect(w.find('.pill__count').text()).toBe('0')
  })

  it.each([
    [{ status: 'pending' }, 'pending'],
    [{ status: 'rejected' }, 'rejected'],
    [{ access: 'private' }, 'private'],
  ])('shows a badge for %o', (over, text) => {
    const w = mountPill(node({ person: person(over) }))
    expect(w.find('.pill__badge').text()).toBe(text)
    expect(w.find('.pill__badge').classes()).toContain(`pill__badge--${text}`)
  })

  it('shows no badge for a public published record', () => {
    expect(mountPill().find('.pill__badge').exists()).toBe(false)
  })

  it('shows no badge for the collapsed pseudo node (person is null)', () => {
    const w = mountPill(
      node({ id: 'collapsed', kind: 'collapsed', label: 'Алаш › … › Орта жүз', person: null, childCount: null, collapsedIds: [1, 2] }),
    )
    expect(w.find('.pill__badge').exists()).toBe(false)
    expect(w.find('button').attributes('aria-label')).toBe('Алаш › … › Орта жүз, Show ancestors')
  })

  it('has an aria-label with the name, generation and child count', () => {
    expect(mountPill().find('button').attributes('aria-label')).toBe('Сақаба, Generation 4, Children: 18')
  })

  it('omits the child count from the aria-label when unknown and includes the badge', () => {
    const w = mountPill(node({ childCount: null, person: person({ status: 'pending' }) }))
    expect(w.find('button').attributes('aria-label')).toBe('Сақаба, pending, Generation 4')
  })

  it('styles by kind and marks the selected node as current', () => {
    const w = mountPill(node({ kind: 'selected' }))
    expect(w.find('button').classes()).toContain('pill--selected')
    expect(w.find('button').attributes('aria-current')).toBe('true')
    expect(mountPill(node({ kind: 'leaf' })).find('button').attributes('aria-current')).toBeUndefined()
  })

  it('uses roving tabindex from the focused prop', () => {
    expect(mountPill(node(), true).find('button').attributes('tabindex')).toBe('0')
    expect(mountPill(node(), false).find('button').attributes('tabindex')).toBe('-1')
  })

  it('emits select with its id on click and focus with its id on focus', async () => {
    const w = mountPill()
    await w.find('button').trigger('click')
    await w.find('button').trigger('focus')
    expect(w.emitted('select')).toEqual([[6]])
    expect(w.emitted('focus')).toEqual([[6]])
  })
})
