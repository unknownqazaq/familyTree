import { afterEach, describe, expect, it } from 'vitest'
import { mount, RouterLinkStub } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import SelectedCard from '../components/tree/SelectedCard.vue'

const i18n = () => createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })
const PERSON = { id: 6, name: 'Сақаба', parent_id: 4, access: 'public', status: 'published', created_by: 1 }

let wrapper
function mountCard(props = {}) {
  wrapper = mount(SelectedCard, {
    props: { person: PERSON, generation: 4, childCount: 18, canEdit: false, canDelete: false, canAdd: false, error: null, ...props },
    global: { plugins: [i18n()], stubs: { RouterLink: RouterLinkStub } },
    attachTo: document.body,
  })
  return wrapper
}

const links = (w) => w.findAllComponents(RouterLinkStub).map((l) => ({ to: l.props('to'), text: l.text() }))
const moreBtn = (w) => w.find('button[aria-label="More"]')

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('SelectedCard content', () => {
  it('shows the name, generation and children count', () => {
    const w = mountCard()
    expect(w.find('h2').text()).toBe('Сақаба')
    expect(w.find('.selected-card__meta').text()).toBe('Generation 4 · Children: 18')
  })

  it('omits the children count when unknown', () => {
    const w = mountCard({ childCount: null })
    expect(w.find('.selected-card__meta').text()).toBe('Generation 4')
  })

  it('always links to the profile; «Add child» goes to /person/new?parent=<id> only when allowed', () => {
    expect(links(mountCard())).toEqual([{ to: '/person/6', text: 'Profile' }])
    wrapper.unmount()
    expect(links(mountCard({ canAdd: true }))).toEqual([
      { to: '/person/6', text: 'Profile' },
      { to: '/person/new?parent=6', text: 'Add child' },
    ])
  })

  it('shows the progress bar while loading', () => {
    expect(mountCard().find('[role="progressbar"]').exists()).toBe(false)
    wrapper.unmount()
    expect(mountCard({ loading: true }).find('[role="progressbar"]').exists()).toBe(true)
  })
})

describe('SelectedCard error state', () => {
  it('shows only the error, no person or actions', () => {
    const w = mountCard({ person: null, error: 'Person not found or hidden', canAdd: true, canEdit: true, canDelete: true })
    expect(w.find('[role="alert"]').text()).toBe('Person not found or hidden')
    expect(w.find('h2').exists()).toBe(false)
    expect(links(w)).toEqual([])
    expect(moreBtn(w).exists()).toBe(false)
  })
})

describe('SelectedCard «⋯» menu', () => {
  it('is absent without edit or delete rights', () => {
    expect(moreBtn(mountCard({ canAdd: true })).exists()).toBe(false)
  })

  it('canEdit only: «Edit» → /person/:id/edit, no «Delete»', async () => {
    const w = mountCard({ canEdit: true })
    expect(moreBtn(w).attributes('aria-expanded')).toBe('false')
    await moreBtn(w).trigger('click')
    expect(moreBtn(w).attributes('aria-expanded')).toBe('true')
    expect(links(w)).toContainEqual({ to: '/person/6/edit', text: 'Edit' })
    expect(w.find('.selected-card__menu-item--danger').exists()).toBe(false)
  })

  it('canDelete only: «Delete» emits delete and closes the menu, no «Edit»', async () => {
    const w = mountCard({ canDelete: true })
    await moreBtn(w).trigger('click')
    expect(links(w).some((l) => l.to === '/person/6/edit')).toBe(false)
    await w.find('.selected-card__menu-item--danger').trigger('click')
    expect(w.emitted('delete')).toHaveLength(1)
    expect(w.find('.selected-card__menu').exists()).toBe(false)
  })

  it('Esc closes the menu and returns focus to «⋯»', async () => {
    const w = mountCard({ canEdit: true, canDelete: true })
    await moreBtn(w).trigger('click')
    const item = w.find('.selected-card__menu-item--danger')
    item.element.focus()
    await item.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(w.find('.selected-card__menu').exists()).toBe(false)
    expect(document.activeElement).toBe(moreBtn(w).element)
  })

  it('a click outside closes the menu', async () => {
    const w = mountCard({ canEdit: true })
    await moreBtn(w).trigger('click')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await nextTick()
    expect(w.find('.selected-card__menu').exists()).toBe(false)
  })
})

describe('SelectedCard while loading', () => {
  it('hides «⋯» and closes an open menu while the next selection loads', async () => {
    const w = mountCard({ canEdit: true, canDelete: true })
    await moreBtn(w).trigger('click')
    expect(w.find('.selected-card__menu').exists()).toBe(true)
    await w.setProps({ loading: true })
    expect(moreBtn(w).exists()).toBe(false)
    expect(w.find('.selected-card__menu').exists()).toBe(false)
    await w.setProps({ loading: false })
    expect(moreBtn(w).attributes('aria-expanded')).toBe('false')
  })
})

describe('SelectedCard load error', () => {
  it('keeps the person and shows the message with «Retry», which emits retry', async () => {
    const w = mountCard({ loadError: 'Could not load children', canAdd: true })
    expect(w.find('h2').text()).toBe('Сақаба')
    const alert = w.find('.selected-card__load-error')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.text()).toContain('Could not load children')
    await alert.find('button').trigger('click')
    expect(w.emitted('retry')).toHaveLength(1)
  })

  it('works without a person (roots view)', () => {
    const w = mountCard({ person: null, loadError: 'Could not load children' })
    expect(w.find('h2').exists()).toBe(false)
    expect(w.find('.selected-card__load-error button').text()).toBe('Retry')
  })

  it('no load error → no retry button', () => {
    expect(mountCard().find('.selected-card__load-error').exists()).toBe(false)
  })
})
