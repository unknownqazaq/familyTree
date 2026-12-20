/**
 * PersonForm «Дочь» checkbox: shown only while «Жена» is not ticked, sends
 * gender 'f' | 'm' (a wife is always 'f'), loads the current gender when
 * editing, and appears on the review step.
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import PersonForm from '../components/PersonForm.vue'

const mountForm = (props, locale = 'en') =>
  mount(PersonForm, {
    props,
    global: { plugins: [createPinia(), createI18n({ legacy: false, locale, fallbackLocale: false, messages })] },
  })

const HUSBAND = { id: 96, name: '18.Жанжігіт', kind: 'person' }
const daughterBox = (w) => w.find('#person-is-daughter')
const wifeBox = (w) => w.find('#person-is-wife')
const submitted = (w) => w.emitted('submit').at(-1)[0]

describe('PersonForm «Дочь»', () => {
  it('edit: the checkbox and its hint; a son is sent as gender m', async () => {
    const w = mountForm({ isEdit: true, initialParent: HUSBAND }, 'ru')
    expect(daughterBox(w).exists()).toBe(true)
    expect(daughterBox(w).element.checked).toBe(false)
    expect(w.text()).toContain('Дочь')
    expect(w.text()).toContain('Отметьте, если это дочь, а не сын')
    await w.find('#person-name').setValue('Бейбіт')
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'person', gender: 'm' })
    expect(submitted(w)).not.toHaveProperty('isDaughter')
  })

  it('ticked: sent as gender f', async () => {
    const w = mountForm({ isEdit: true, initialParent: HUSBAND })
    await w.find('#person-name').setValue('Ақбала')
    await daughterBox(w).setValue(true)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'person', gender: 'f' })
  })

  it('labels in Kazakh and English', () => {
    expect(mountForm({ isEdit: true }, 'kk').text()).toContain('Қызы')
    expect(mountForm({ isEdit: true }, 'kk').text()).toContain('Ұл емес, қыз болса белгілеңіз')
    expect(mountForm({ isEdit: true }, 'en').text()).toContain('Daughter')
    expect(mountForm({ isEdit: true }, 'en').text()).toContain('Tick if this is a daughter, not a son')
  })

  it('edit: loads the current gender', () => {
    const w = mountForm({
      isEdit: true,
      initialData: { id: 116, name: 'Ақбала', parent_id: 96, kind: 'person', gender: 'f' },
      initialParent: HUSBAND,
    })
    expect(daughterBox(w).element.checked).toBe(true)
  })

  it('hidden while «Жена» is ticked; a wife is sent as gender f', async () => {
    const w = mountForm({ isEdit: true, initialParent: HUSBAND })
    await w.find('#person-name').setValue('Күнбөпе')
    await wifeBox(w).setValue(true)
    expect(daughterBox(w).exists()).toBe(false)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'wife', gender: 'f' })
  })

  it('ticking «Жена» resets «Дочь»: unticking it again gives a son (m)', async () => {
    const w = mountForm({ isEdit: true, initialParent: HUSBAND })
    await w.find('#person-name').setValue('Ақбала')
    await daughterBox(w).setValue(true)
    await wifeBox(w).setValue(true)
    await wifeBox(w).setValue(false)
    expect(daughterBox(w).element.checked).toBe(false)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'person', gender: 'm' })
  })

  it('edit a wife into an ordinary person: gender back to m unless «Дочь» is ticked', async () => {
    const w = mountForm({
      isEdit: true,
      initialData: { id: 107, name: 'Жүзбике', parent_id: 96, kind: 'wife', gender: 'f' },
      initialParent: HUSBAND,
    })
    expect(daughterBox(w).exists()).toBe(false)
    await wifeBox(w).setValue(false)
    expect(daughterBox(w).element.checked).toBe(false)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'person', gender: 'm' })
    await daughterBox(w).setValue(true)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'person', gender: 'f' })
  })

  it('a wife whose parent becomes a wife: the box unticks and «Дочь» comes back', async () => {
    const w = mountForm({
      isEdit: true,
      initialData: { id: 107, name: 'Жүзбике', parent_id: 96, kind: 'wife', gender: 'f' },
      initialParent: HUSBAND,
    })
    await w.setProps({ initialParent: { id: 104, name: 'Күнбөпе', kind: 'wife' } })
    expect(wifeBox(w).element.checked).toBe(false)
    expect(daughterBox(w).exists()).toBe(true)
    await w.find('form').trigger('submit')
    expect(submitted(w)).toMatchObject({ kind: 'person', gender: 'm' })
  })

  it('create wizard: on the relations step, in the review, sent as f', async () => {
    const w = mountForm({ isEdit: false, initialParent: HUSBAND })
    await w.find('#s-name').setValue('Ақбала')
    const next = () => w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    expect(daughterBox(w).exists()).toBe(false) // name step
    await next()
    await daughterBox(w).setValue(true)
    await next()
    await next()
    expect(w.find('.review-card').text()).toContain('Daughter')
    await next()
    expect(submitted(w)).toMatchObject({ name: 'Ақбала', kind: 'person', gender: 'f' })
  })

  it('create wizard: a son has no «Дочь» row in the review', async () => {
    const w = mountForm({ isEdit: false, initialParent: HUSBAND })
    await w.find('#s-name').setValue('Бейбіт')
    const next = () => w.findAll('.step-nav .btn-primary').at(-1).trigger('click')
    for (let i = 0; i < 3; i++) await next()
    expect(w.find('.review-card').text()).not.toContain('Daughter')
    await next()
    expect(submitted(w)).toMatchObject({ kind: 'person', gender: 'm' })
  })
})
