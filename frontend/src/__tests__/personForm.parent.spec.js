import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import PersonForm from '../components/PersonForm.vue'
import PersonPicker from '../components/search/PersonPicker.vue'

const mountForm = (props) =>
  mount(PersonForm, {
    props,
    global: { plugins: [createPinia(), createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })] },
  })

describe('PersonForm initialParent', () => {
  it('preselects the parent and submits its id', async () => {
    const w = mountForm({ isEdit: true, initialParent: { id: 4, name: 'Керей' } })
    expect(w.find('.selected-parent').text()).toContain('Керей')
    await w.find('#person-name').setValue('Сақаба')
    await w.find('form').trigger('submit')
    expect(w.emitted('submit')[0][0]).toMatchObject({ name: 'Сақаба', parent_id: 4 })
  })

  it('applies a parent that arrives after mount', async () => {
    const w = mountForm({ isEdit: true, initialParent: null })
    expect(w.find('.selected-parent').exists()).toBe(false)
    await w.setProps({ initialParent: { id: 6, name: 'Сақаба' } })
    expect(w.find('.selected-parent').text()).toContain('Сақаба')
  })
})

describe('PersonForm alt name and «Жена — мать ветки»', () => {
  const wifeBox = (w) => w.find('#person-is-wife')
  const submitted = (w) => w.emitted('submit').at(-1)[0]

  it('the checkbox is disabled without a parent', () => {
    const w = mountForm({ isEdit: true })
    expect(wifeBox(w).attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('Wife — branch mother')
  })

  it('the checkbox is disabled when the parent is a wife', () => {
    const w = mountForm({ isEdit: true, initialParent: { id: 103, name: 'Күнбөпе', kind: 'wife' } })
    expect(wifeBox(w).attributes('disabled')).toBeDefined()
  })

  it('checked with «Шаңия» → kind wife and alt_name sent', async () => {
    const w = mountForm({ isEdit: true, initialParent: { id: 96, name: '18.Жанжігіт', kind: 'person' } })
    expect(wifeBox(w).attributes('disabled')).toBeUndefined()
    await w.find('#person-name').setValue('Күнбөпе')
    await w.find('#person-alt-name').setValue('  Шаңия ')
    await wifeBox(w).setValue(true)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ name: 'Күнбөпе', parent_id: 96, kind: 'wife', alt_name: 'Шаңия' })
  })

  it('edit: an emptied alt name is sent as "" so the server clears it (null would keep the old one)', async () => {
    const w = mountForm({
      isEdit: true,
      initialData: { id: 150, name: 'Сайболат', parent_id: 96, alt_name: 'Сайбол' },
      initialParent: { id: 96, name: '18.Жанжігіт' },
    })
    await w.find('#person-alt-name').setValue('   ')
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'person', alt_name: '' })
  })

  it('create: an empty alt name is sent as null', async () => {
    const w = mountForm({ isEdit: false, initialParent: { id: 96, name: '18.Жанжігіт' } })
    await w.find('#s-name').setValue('Сайболат')
    const next = () => w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    for (let i = 0; i < 4; i++) await next()
    expect(submitted(w)).toMatchObject({ kind: 'person', alt_name: null })
  })

  it('says when another parent is chosen or the parent is taken off', async () => {
    const w = mountForm({ isEdit: false, initialParent: { id: 96, name: '18.Жанжігіт' } })
    const next = () => w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    await w.find('#s-name').setValue('Сайболат')
    await next()
    w.findComponent(PersonPicker).vm.$emit('select', { id: 97, name: 'Басқа', kind: 'person' })
    await w.vm.$nextTick()
    await w.find('.btn-remove').trigger('click')
    expect(w.emitted('parent-change')).toEqual([[97], [null]])
  })

  it('edit: the parent can be changed but not cleared (no «×»)', async () => {
    const w = mountForm({
      isEdit: true,
      initialData: { id: 107, name: 'Жүзбике', parent_id: 96, kind: 'wife', alt_name: 'Жүзке' },
      initialParent: { id: 96, name: '18.Жанжігіт', kind: 'person' },
    })
    expect(wifeBox(w).element.checked).toBe(true)
    expect(w.find('#person-alt-name').element.value).toBe('Жүзке')
    expect(w.find('.selected-parent').text()).toContain('18.Жанжігіт')
    expect(w.find('.btn-remove').exists()).toBe(false)
    // Another man as the new parent: still a wife.
    w.findComponent(PersonPicker).vm.$emit('select', { id: 97, name: 'Басқа', kind: 'person' })
    await w.vm.$nextTick()
    expect(wifeBox(w).element.checked).toBe(true)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ parent_id: 97, kind: 'wife', alt_name: 'Жүзке' })
    // A wife as the new parent: the box is disabled and unticked.
    w.findComponent(PersonPicker).vm.$emit('select', { id: 104, name: 'Жүзбике', kind: 'wife' })
    await w.vm.$nextTick()
    expect(wifeBox(w).attributes('disabled')).toBeDefined()
    expect(wifeBox(w).element.checked).toBe(false)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ parent_id: 104, kind: 'person' })
  })

  it('create: the parent can still be cleared, which unticks the box', async () => {
    const w = mountForm({ isEdit: false, initialParent: { id: 96, name: '18.Жанжігіт', kind: 'person' } })
    await w.find('#s-name').setValue('Бейбіт')
    await w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    await wifeBox(w).setValue(true)
    await w.find('.btn-remove').trigger('click')
    expect(wifeBox(w).attributes('disabled')).toBeDefined()
    expect(wifeBox(w).element.checked).toBe(false)
  })

  it('create wizard: alt name on the name step, the checkbox on the relations step', async () => {
    const w = mountForm({ isEdit: false, initialParent: { id: 96, name: '18.Жанжігіт', kind: 'person' } })
    await w.find('#s-name').setValue('Бейбіт')
    await w.find('#s-alt-name').setValue('Бейбітжан')
    const next = () => w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    await next()
    await w.find('#person-is-wife').setValue(true)
    await next()
    await next()
    expect(w.find('.review-card').text()).toContain('Бейбітжан')
    expect(w.find('.review-card').text()).toContain('Wife — branch mother')
    await w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    expect(submitted(w)).toMatchObject({ name: 'Бейбіт', parent_id: 96, kind: 'wife', alt_name: 'Бейбітжан' })
  })

  it('edit reused for another :id: a parent going back to null is not kept (stale wife parent)', async () => {
    // Person 1: a son whose parent is the wife Күнбөпе.
    const w = mountForm({
      isEdit: true,
      initialData: { id: 111, name: 'Байғазы', parent_id: 103, kind: 'person' },
      initialParent: { id: 103, name: 'Күнбөпе', kind: 'wife' },
    })
    expect(wifeBox(w).attributes('disabled')).toBeDefined()
    // Person 2: a wife whose husband is hidden (no parent record).
    await w.setProps({ initialParent: null })
    await w.setProps({ initialData: { id: 107, name: 'Жүзбике', parent_id: 999, kind: 'wife' } })
    expect(w.find('.selected-parent').exists()).toBe(false)
    expect(wifeBox(w).attributes('disabled')).toBeUndefined()
    expect(wifeBox(w).element.checked).toBe(true)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ parent_id: 999, kind: 'wife' })
  })

  it('create: a parent from the query going away clears the parent', async () => {
    const w = mountForm({ isEdit: false, initialParent: { id: 96, name: '18.Жанжігіт', kind: 'person' } })
    await w.setProps({ initialParent: null })
    expect(w.find('.selected-parent').exists()).toBe(false)
    await w.find('#s-name').setValue('Бейбіт')
    const next = () => w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    for (let i = 0; i < 4; i++) await next()
    expect(submitted(w)).toMatchObject({ parent_id: null })
  })
})
