import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import TreeLegend from '../components/tree/TreeLegend.vue'

describe('TreeLegend', () => {
  it('has no card frame: a plain row of items', () => {
    const i18n = createI18n({ legacy: false, locale: 'en', messages })
    const w = mount(TreeLegend, { global: { plugins: [i18n] } })
    const root = w.element
    expect(root.className).toBe('tree-legend')
    expect(root.getAttribute('style')).toBeNull()
    expect(w.findAll('li')).toHaveLength(3)
  })
})
