import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import TreePill from '../components/tree/TreePill.vue'
import { LAYOUT } from '../utils/treeLayout.js'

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

  it('shows the child count when it is known (and › while the branch is closed)', () => {
    const w = mountPill()
    expect(w.find('.pill__count').text()).toBe('18')
    expect(w.find('.pill__chevron').exists()).toBe(true)
  })

  it('omits a zero child count from the aria-label when the node is expandable', () => {
    const w = mountPill(node({ childCount: 0, hasChildren: true }))
    expect(w.find('button').attributes('aria-label')).not.toMatch(/Children/)
    const leaf = mountPill(node({ childCount: 0, hasChildren: false }))
    expect(leaf.find('button').attributes('aria-label')).toMatch(/Children: 0/)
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

  it('shows no count for a parent without children (children_count 0)', () => {
    const w = mountPill(node({ kind: 'leaf', childCount: 0, hasChildren: false }))
    expect(w.find('.pill__count').exists()).toBe(false)
    expect(w.find('.pill__end').exists()).toBe(false)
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

describe('TreePill — Tree A look', () => {
  it('renders the label at 14px with the count and chevron at the end', () => {
    const w = mountPill()
    expect(w.find('button').attributes('style')).toContain('font-size: 14px')
    const end = w.find('.pill__end')
    expect(end.find('.pill__count').text()).toBe('18')
    expect(end.find('.pill__chevron').text()).toBe('›')
    // the label comes first, the end group last
    const kids = w.find('button').element.children
    expect(kids[0].classList.contains('pill__label')).toBe(true)
    expect(kids[kids.length - 1].classList.contains('pill__end')).toBe(true)
  })

  it.each(['path', 'selected'])('an open %s node shows the count without the chevron', (kind) => {
    const w = mountPill(node({ kind }))
    expect(w.find('.pill__count').text()).toBe('18')
    expect(w.find('.pill__chevron').exists()).toBe(false)
  })

  it('caps the column at maxPillW and keeps the count', () => {
    const label = 'а'.repeat(80)
    const w = mountPill(node({ label, childCount: 5, w: LAYOUT.maxPillW }))
    expect(w.find('button').attributes('style')).toContain(`width: ${LAYOUT.maxPillW}px`)
    expect(w.find('.pill__label').text()).toBe(label)
    expect(w.find('button').attributes('title')).toBe(label)
    expect(w.find('.pill__count').text()).toBe('5')
  })

  it('falls back to › without children_count', () => {
    const w = mountPill(node({ kind: 'branch', childCount: null, hasChildren: true }))
    expect(w.find('.pill__count').exists()).toBe(false)
    expect(w.find('.pill__chevron').text()).toBe('›')
  })

  it('the collapsed ancestors pill has no chevron', () => {
    const w = mountPill(
      node({ id: 'collapsed', kind: 'collapsed', label: 'Алаш › … › Орта жүз', person: null, childCount: null, hasChildren: true }),
    )
    expect(w.find('.pill__chevron').exists()).toBe(false)
    expect(w.find('.pill__count').exists()).toBe(false)
  })
})

describe('TreePill open state', () => {
  const btn = (over) => mountPill(node(over)).find('button')

  it('tells an open branch from a closed one: aria-expanded, no ›, its own look', () => {
    const open = btn({ open: true })
    expect(open.attributes('aria-expanded')).toBe('true')
    expect(open.classes()).toContain('pill--open')
    expect(open.find('.pill__chevron').exists()).toBe(false)
    const closed = btn({ open: false })
    expect(closed.attributes('aria-expanded')).toBe('false')
    expect(closed.classes()).not.toContain('pill--open')
  })

  it('a closed selected node shows › again', () => {
    const b = btn({ kind: 'selected', open: false })
    expect(b.find('.pill__chevron').exists()).toBe(true)
    expect(b.attributes('aria-expanded')).toBe('false')
  })

  it('a person without children has no aria-expanded', () => {
    expect(btn({ kind: 'leaf', hasChildren: false, childCount: 0, open: false }).attributes('aria-expanded')).toBeUndefined()
  })
})
