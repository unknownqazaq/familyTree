/**
 * EditPerson: where a successful save returns to (PersonForm stubbed).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { useTreeStore } from '../stores/tree'
import EditPerson from '../views/EditPerson.vue'

const Blank = { template: '<div />' }
const PersonFormStub = { name: 'PersonForm', template: '<form />', emits: ['submit', 'cancel'] }

let wrapper
let router
let treeStore

async function mountAt(path) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tree', name: 'tree', component: Blank },
      { path: '/tree/:id', name: 'tree-person', component: Blank },
      { path: '/person/new', name: 'new-person', component: EditPerson },
      { path: '/person/:id/edit', name: 'edit-person', component: EditPerson },
    ],
  })
  router.push(path)
  await router.isReady()
  wrapper = mount(EditPerson, {
    global: {
      plugins: [router, createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })],
      stubs: { PersonForm: PersonFormStub },
    },
  })
  await flushPromises()
}

const submit = async () => {
  wrapper.findComponent(PersonFormStub).vm.$emit('submit', { name: 'X' })
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  treeStore = useTreeStore()
  treeStore.fetchPerson = vi.fn(async (id) => ({ id, name: 'P', parent_id: null }))
  treeStore.updatePerson = vi.fn(async (id, data) => ({ id, ...data }))
  treeStore.createPerson = vi.fn(async (data) => ({ id: 50, ...data }))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('EditPerson after save', () => {
  it('edit mode returns to the edited person on the tree', async () => {
    await mountAt('/person/6/edit')
    await submit()
    expect(treeStore.updatePerson).toHaveBeenCalledWith(6, { name: 'X' })
    expect(router.currentRoute.value.fullPath).toBe('/tree/6')
  })

  it('create with ?parent returns to the parent', async () => {
    await mountAt('/person/new?parent=4')
    await submit()
    expect(router.currentRoute.value.fullPath).toBe('/tree/4')
  })

  it('create without a parent returns to /tree', async () => {
    await mountAt('/person/new')
    await submit()
    expect(router.currentRoute.value.fullPath).toBe('/tree')
  })
})
