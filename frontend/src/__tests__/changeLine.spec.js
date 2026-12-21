/** One change line: how an order is told. */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n from '../i18n'
import ChangeLine from '../components/requests/ChangeLine.vue'

const order = (was, now) => mount(ChangeLine, {
  props: { line: { key: 'k', action: 'order', name: 'Сақаба', was, now: { order: now }, notes: [] } },
  global: { plugins: [i18n] },
})

describe('ChangeLine: order', () => {
  it('with an old order: was and now', () => {
    i18n.global.locale.value = 'en'
    const texts = order({ order: ['B', 'A'] }, ['A', 'B']).findAll('.change__order').map((p) => p.text())
    expect(texts).toEqual(['Was: B, A', 'Now: A, B'])
  })

  it('an old order with nobody in it is no «Was»: one list, the new order', () => {
    i18n.global.locale.value = 'en'
    const texts = order({ order: [] }, ['A', 'B']).findAll('.change__order').map((p) => p.text())
    expect(texts).toEqual(['New order: A, B'])
  })
})
