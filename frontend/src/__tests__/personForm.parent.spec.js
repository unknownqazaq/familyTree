import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import PersonForm from '../components/PersonForm.vue'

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
