import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { messages } from '../i18n/index.js'
import MotherLabel from '../components/tree/MotherLabel.vue'

const node = (over = {}) => ({
  id: 103,
  label: 'Күнбөпе',
  depth: 2,
  parentId: 96,
  kind: 'mother',
  childCount: 3,
  hasChildren: true,
  person: null,
  selected: false,
  onPath: false,
  empty: false,
  x: 10,
  y: 20,
  w: 190,
  h: 25,
  ...over,
})

async function mountLabel(n = node(), locale = 'ru') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  router.push('/')
  await router.isReady()
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: 'en', messages })
  return mount(MotherLabel, { props: { node: n }, global: { plugins: [i18n, router] } })
}

describe('MotherLabel (Tree A)', () => {
  it('puts the name in a dashed chip, followed by the suffix', async () => {
    const w = await mountLabel()
    expect(w.find('.mother-label__chip').text()).toBe('Күнбөпе')
    expect(w.find('.mother-label__suffix').text()).toBe('— мать ветки')
    expect(w.find('a').text()).toBe('Күнбөпе — мать ветки')
    expect(w.find('a').attributes('href')).toBe('/person/103')
    expect(w.find('a').attributes('title')).toBe('Күнбөпе — мать ветки')
  })

  it.each([
    ['kk', '— бұтақ анасы'],
    ['en', '— branch mother'],
  ])('suffix in %s', async (locale, suffix) => {
    const w = await mountLabel(node(), locale)
    expect(w.find('.mother-label__suffix').text()).toBe(suffix)
  })

  it('keeps the second «no sons yet» row for an empty mother', async () => {
    const w = await mountLabel(node({ empty: true, childCount: 0, h: 50 }))
    expect(w.find('.mother-label__empty').text()).toBe('сыновей пока нет')
  })

  it('takes the column width', async () => {
    const w = await mountLabel()
    expect(w.find('a').attributes('style')).toContain('width: 190px')
  })
})
