import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import SearchResultCard from '../components/search/SearchResultCard.vue'

describe('SearchResultCard', () => {
  it('shows the alternative name', () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [] })
    const w = mount(SearchResultCard, {
      props: { person: { id: 1, name: 'Сақаба', alt_name: 'Шаңия' } },
      global: { plugins: [router] },
    })
    expect(w.find('.person-name').text()).toBe('Сақаба (Шаңия)')
  })
})
