import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import appI18n from '../i18n/index.js'
import SearchResultCard from '../components/search/SearchResultCard.vue'

// The app's i18n instance: it carries the ru plural rules.
function mountCard(props, locale = 'ru') {
  appI18n.global.locale.value = locale
  return mount(SearchResultCard, { props, global: { plugins: [appI18n] } })
}
afterEach(() => { appI18n.global.locale.value = 'ru' })

const sakabaSon = {
  id: 1030,
  name: 'Құсайын',
  kind: 'person',
  children_count: 11,
  father: { id: 1012, name: 'Сақаба', alt_name: null },
  generation: 13,
  path: [
    { id: 86, name: 'Орта жүз' },
    { id: 3, name: 'Керей' },
    { id: 1012, name: 'Сақаба' },
  ],
}

describe('SearchResultCard', () => {
  it('shows the alternative name', () => {
    const w = mountCard({ person: { id: 1, name: 'Сақаба', alt_name: 'Шаңия' } })
    expect(w.find('.person-name').text()).toBe('Сақаба (Шаңия)')
  })

  it('card shows son-of, generation, children and path', () => {
    const w = mountCard({ person: sakabaSon })
    expect(w.find('.person-name').text()).toBe('Құсайын')
    expect(w.find('.meta').text()).toBe('отец — Сақаба · 13 колено · 11 детей')
    expect(w.find('.path').text()).toBe('Орта жүз › Керей › Сақаба')
    expect(w.find('.dup-flag').exists()).toBe(false)
  })

  it('says no children for a leaf and shows alt names in the path', () => {
    const w = mountCard({
      person: { ...sakabaSon, children_count: 0, path: [{ id: 1, name: 'Милю', alt_name: 'Әлмембет' }] },
    })
    expect(w.find('.meta').text()).toBe('отец — Сақаба · 13 колено · нет детей')
    expect(w.find('.path').text()).toBe('Милю (Әлмембет)')
  })

  it('card says wife of for a wife', () => {
    const w = mountCard({
      person: {
        id: 5,
        name: 'Айша',
        kind: 'wife',
        children_count: 2,
        father: { id: 1030, name: 'Құсайын' },
        generation: null,
        path: [{ id: 1030, name: 'Құсайын' }],
      },
    })
    expect(w.find('.meta').text()).toBe('муж — Құсайын · 2 ребёнка')
  })

  it('omits the generation when the chain is hidden', () => {
    const w = mountCard({ person: { ...sakabaSon, generation: null } })
    expect(w.find('.meta').text()).toBe('отец — Сақаба · 11 детей')
  })

  it('card without path or father still renders the name', () => {
    const w = mountCard({ person: { id: 2, name: 'Құсайын', parent_id: 1 } })
    expect(w.find('.person-name').text()).toBe('Құсайын')
    expect(w.find('.meta').exists()).toBe(false)
    expect(w.find('.path').exists()).toBe(false)
  })

  it('marks a possible duplicate', () => {
    const w = mountCard({ person: sakabaSon, duplicate: true })
    expect(w.find('.result-card').classes()).toContain('is-dup')
    expect(w.find('.dup-flag').text()).toBe('два с одним отцом — проверить дубль')
  })

  it('speaks English and Kazakh too', () => {
    expect(mountCard({ person: sakabaSon }, 'en').find('.meta').text()).toBe(
      'son of Сақаба · Generation 13 · 11 children',
    )
    expect(mountCard({ person: sakabaSon }, 'kk').find('.meta').text()).toBe('Сақаба ұлы · 13-буын · 11 бала')
  })
})

describe('SearchResultCard daughter', () => {
  const daughter = { ...sakabaSon, name: 'Ақбала', gender: 'f' }

  it('a daughter gets «daughter of» in every locale', () => {
    expect(mountCard({ person: daughter }, 'kk').find('.meta').text()).toBe('Сақаба қызы · 13-буын · 11 бала')
    expect(mountCard({ person: daughter }, 'ru').find('.meta').text()).toBe('отец — Сақаба · 13 колено · 11 детей')
    expect(mountCard({ person: daughter }, 'en').find('.meta').text()).toBe(
      'daughter of Сақаба · Generation 13 · 11 children',
    )
  })

  it('a wife stays «wife of» whatever her gender', () => {
    const wife = { ...daughter, kind: 'wife', generation: null }
    expect(mountCard({ person: wife }, 'kk').find('.meta').text()).toBe('Сақаба әйелі · 11 бала')
  })
})

describe('SearchResultCard long path', () => {
  // happy-dom does no layout, so assert the wrapping rules in the SFC style.
  it('lets a long path wrap instead of overflowing the phone sheet', async () => {
    const { default: src } = await import('../components/search/SearchResultCard.vue?raw')
    const rule = src.match(/\.path\s*\{([^}]*)\}/)[1]
    expect(rule).toMatch(/overflow-wrap:\s*anywhere/)
    expect(rule).toMatch(/min-width:\s*0/)
  })
})
