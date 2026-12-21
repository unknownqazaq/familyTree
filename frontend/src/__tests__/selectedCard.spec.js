import { afterEach, describe, expect, it } from 'vitest'
import { mount, RouterLinkStub } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import appI18n from '../i18n/index.js'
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
    expect(w.find('.selected-card__meta').text()).toBe('Generation 4')
    expect(w.find('.selected-card__counts').text()).toBe('18 children')
  })

  it('omits the children count when unknown', () => {
    const w = mountCard({ childCount: null })
    expect(w.find('.selected-card__meta').text()).toBe('Generation 4')
    expect(w.find('.selected-card__counts').exists()).toBe(false)
  })

  it('always links to the profile; the ways into the family panel are there only when allowed', async () => {
    expect(links(mountCard())).toEqual([{ to: '/person/6', text: 'Profile' }])
    wrapper.unmount()
    const w = mountCard({ canAdd: true })
    expect(links(w)).toEqual([
      { to: '/person/6', text: 'Profile' },
      { to: '/tree/6/family', text: 'Edit descendants' },
    ])
    await moreBtn(w).trigger('click')
    // The visible button is enough: no second «Edit descendants» in the menu.
    expect(w.find('.selected-card__menu').findAllComponents(RouterLinkStub).map((l) => [l.text(), l.props('to')])).toEqual([
      ['Add child', '/tree/6/family?add=1'],
    ])
  })

  it.each([
    ['pending', { status: 'pending' }],
    ['rejected', { status: 'rejected' }],
    ['private', { access: 'private' }],
  ])('says that not everyone sees the record: %s', (mark, extra) => {
    const w = mountCard({ person: { ...PERSON, ...extra } })
    expect(w.find(`.selected-card__mark--${mark}`).text()).toBe(messages.en.tree.badge[mark])
  })

  it('a record that everyone sees has no mark', () => {
    expect(mountCard().find('.selected-card__mark').exists()).toBe(false)
  })

  it('shows the progress bar while loading', () => {
    expect(mountCard().find('[role="progressbar"]').exists()).toBe(false)
    wrapper.unmount()
    expect(mountCard({ loading: true }).find('[role="progressbar"]').exists()).toBe(true)
  })

  it('shows the shape of the card while nobody is loaded yet, not an empty sheet', () => {
    expect(mountCard({ loading: true }).find('.selected-card__skeleton').exists()).toBe(false)
    wrapper.unmount()
    const w = mountCard({ person: null, loading: true })
    expect(w.find('.selected-card__skeleton').exists()).toBe(true)
    wrapper.unmount()
    expect(mountCard({ person: null, error: 'not found' }).find('.selected-card__skeleton').exists()).toBe(false)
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
  it('is absent without edit, delete or add rights', () => {
    expect(moreBtn(mountCard()).exists()).toBe(false)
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

  it('a way into the panel closes the menu and leaves the focus on «⋯», where it returns from the panel', async () => {
    const w = mountCard({ canAdd: true })
    await moreBtn(w).trigger('click')
    const item = w.find('.selected-card__menu a')
    item.element.focus()
    await item.trigger('click')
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


describe('SelectedCard as in the mockup', () => {
  const ru = (props = {}) => {
    wrapper = mount(SelectedCard, {
      props: { person: { ...PERSON, alt_name: 'Шаңия' }, generation: 12, childCount: 14, descendantCount: 53, altName: 'Шаңия', canAdd: true, ...props },
      global: { plugins: [appI18n], stubs: { RouterLink: RouterLinkStub } },
      attachTo: document.body,
    })
    return wrapper
  }
  const origWidth = window.innerWidth
  afterEach(() => {
    appI18n.global.locale.value = 'ru'
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth })
  })

  it('shows alt name and generation on one line', () => {
    appI18n.global.locale.value = 'ru'
    expect(ru().find('.selected-card__meta').text()).toContain('также Шаңия · 12 колено')
  })

  it('pluralises children and descendants in ru', () => {
    appI18n.global.locale.value = 'ru'
    expect(ru().find('.selected-card__counts').text()).toBe('14 детей · 53 потомка')
    wrapper.unmount()
    expect(ru({ childCount: 1, descendantCount: 21 }).find('.selected-card__counts').text()).toBe('1 ребёнок · 21 потомок')
    wrapper.unmount()
    expect(ru({ childCount: 3 }).find('.selected-card__counts').text()).toContain('3 ребёнка')
  })

  it('hides the descendants half while unknown', () => {
    appI18n.global.locale.value = 'ru'
    const text = ru({ descendantCount: null }).find('.selected-card__counts').text()
    expect(text).toBe('14 детей')
    expect(text).not.toContain('·')
  })

  it('a wife has the branch-mother badge instead of a generation', () => {
    appI18n.global.locale.value = 'ru'
    const w = ru({ person: { ...PERSON, kind: 'wife', alt_name: null }, altName: null, generation: 0 })
    expect(w.find('.selected-card__badge').exists()).toBe(true)
    expect(w.find('.selected-card__meta').text()).not.toContain('колено')
  })

  it('stacks Profile (primary) above Edit descendants', () => {
    appI18n.global.locale.value = 'ru'
    const w = ru()
    const btns = w.findAll('.selected-card__actions a')
    expect(btns.map((b) => b.text())).toEqual(['Профиль', 'Изменить потомков'])
    expect(btns[0].classes()).toContain('btn-primary')
    expect(btns[1].classes()).not.toContain('btn-primary')
  })

  it('hides Edit descendants without canAdd', () => {
    appI18n.global.locale.value = 'ru'
    const w = ru({ canAdd: false })
    expect(w.findAll('.selected-card__actions a').map((b) => b.text())).toEqual(['Профиль'])
  })

  it('phone sheet has Profile, Descendants and share', async () => {
    appI18n.global.locale.value = 'ru'
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    const w = ru({ canAdd: false })
    expect(w.find('.selected-card__sub').text()).toBe('Шаңия · 14 детей')
    expect(w.find('.selected-card__head .selected-card__sub').exists()).toBe(true)
    const row = w.findAll('.selected-card__actions > *')
    expect(row.map((b) => b.text())).toEqual(['Профиль', 'Потомки', '↗'])
    const share = w.find('button[aria-label="Поделиться линией"]')
    expect(share.exists()).toBe(true)
    await share.trigger('click')
    expect(w.emitted('share')).toHaveLength(1)
    expect(links(w)[1].to).toBe('/person/6#children')
    expect(w.find('button[aria-label="Ещё"]').exists()).toBe(false)
  })

  it('phone: «Потомки» still leads to the profile, the panel is in «⋯»', async () => {
    appI18n.global.locale.value = 'ru'
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    const w = ru({ canEdit: true, person: { ...PERSON, status: 'pending' } })
    expect(w.find('.selected-card__sub .selected-card__mark').text()).toBe('на проверке')
    expect(w.findAll('.selected-card__actions a').map((b) => b.text())).toEqual(['Профиль', 'Потомки'])
    await w.find('.selected-card__more-btn').trigger('click')
    expect(w.find('.selected-card__menu').findAllComponents(RouterLinkStub).map((l) => [l.text(), l.props('to')])).toEqual([
      ['Изменить', '/person/6/edit'],
      ['Изменить потомков', '/tree/6/family'],
      ['Добавить ребёнка', '/tree/6/family?add=1'],
    ])
  })
})
