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
import { useAuthStore } from '../stores/auth'
import EditPerson from '../views/EditPerson.vue'
import RealPersonForm from '../components/PersonForm.vue'

const Blank = { template: '<div />' }
const PersonFormStub = {
  name: 'PersonForm',
  template: '<form />',
  props: ['initialData', 'initialParent', 'isEdit', 'loading', 'error'],
  emits: ['submit', 'cancel'],
}

let wrapper
let locale = 'en'
let router
let treeStore

async function mountAt(path, stubs = { PersonForm: PersonFormStub }) {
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
      plugins: [router, createI18n({ legacy: false, locale, fallbackLocale: 'en', messages })],
      stubs,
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
  treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { id, name: 'Parent', kind: 'person' } }))
  treeStore.updatePerson = vi.fn(async (id, data) => ({ id, ...data }))
  treeStore.createPerson = vi.fn(async (data) => ({ id: 50, ...data }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  locale = 'en'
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

describe('EditPerson parent and server errors', () => {
  const form = () => wrapper.findComponent(PersonFormStub)

  it('edit mode loads the current parent (its kind) for the form', async () => {
    treeStore.fetchPerson = vi.fn(async (id) => ({ id, name: 'Күнбөпе', parent_id: 96, kind: 'wife' }))
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { id, name: '18.Жанжігіт', kind: 'person' } }))
    await mountAt('/person/103/edit')
    expect(treeStore.fetchPersonResult).toHaveBeenCalledWith(96)
    expect(form().props('initialParent')).toMatchObject({ id: 96, kind: 'person' })
  })

  it.each([
    ['wife cannot have wives', 'Среди детей этой записи есть жёны, поэтому она не может быть женой'],
    ['parent cannot be a wife', 'Выбранный родитель — жена; жену нельзя записать под женой'],
    ['husband must be male', 'У него есть жёны — его нельзя отметить как дочь'],
    ["wife's parent must be male", 'Жену можно добавить только мужчине'],
    ['wife must have a parent', 'У жены должен быть родитель: выберите мужа'],
    ['alt_name too long', 'Другое имя слишком длинное (до 255 символов)'],
    ['invalid kind', 'Не удалось сохранить человека'],
  ])('a 400 «%s» is shown in words', async (msg, text) => {
    treeStore.updatePerson = vi.fn(async () => {
      throw Object.assign(new Error('400'), { response: { status: 400, data: { error: msg } } })
    })
    locale = 'ru'
    await mountAt('/person/6/edit')
    await submit()
    expect(form().props('error')).toBe(text)
    expect(router.currentRoute.value.fullPath).toBe('/person/6/edit')
  })
})

describe('EditPerson delete', () => {
  it('a 409 «person has wives» is shown in words and stays on the page', async () => {
    treeStore.deletePerson = vi.fn(async () => {
      throw Object.assign(new Error('409'), { response: { status: 409, data: { error: 'person has wives' } } })
    })
    vi.stubGlobal('confirm', () => true)
    locale = 'ru'
    await mountAt('/person/6/edit')
    await wrapper.find('.btn-danger').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(PersonFormStub).props('error')).toBe('Сначала удалите или перенесите его жён')
    expect(router.currentRoute.value.fullPath).toBe('/person/6/edit')
  })
})

describe('EditPerson with the real form', () => {
  it('erasing «Другое имя» sends a non-null empty string to updatePerson', async () => {
    treeStore.fetchPerson = vi.fn(async (id) => ({ id, name: 'Сақаба', parent_id: 204, alt_name: 'Шаңия' }))
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { id, name: 'Сеңге', kind: 'person' } }))
    await mountAt('/person/205/edit', { PersonForm: RealPersonForm })
    const alt = wrapper.find('#person-alt-name')
    expect(alt.element.value).toBe('Шаңия')
    await alt.setValue('')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(treeStore.updatePerson).toHaveBeenCalledTimes(1)
    const [id, body] = treeStore.updatePerson.mock.calls[0]
    expect(id).toBe(205)
    expect(body.alt_name).toBe('')
    expect(body).toMatchObject({ parent_id: 204, kind: 'person' })
  })
})

describe('EditPerson delete', () => {
  const live = { id: 6, name: 'P', parent_id: null, access: 'public', status: 'published', created_by: 1 }
  const danger = () => wrapper.find('.danger-zone .btn-danger')

  it('a request keeps the page, shows the notice and can be withdrawn', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    useAuthStore().user = { id: 1, role: 'user' }
    treeStore.fetchPerson = vi.fn(async () => ({ ...live, moderation_note: { action: 'kept', note: null } }))
    treeStore.deletePerson = vi.fn(async () => true)
    treeStore.cancelDeletion = vi.fn(async () => {})
    await mountAt('/person/6/edit')
    expect(wrapper.find('.danger-zone').text()).toContain('a moderator will decide')
    await danger().trigger('click')
    await flushPromises()
    expect(confirm.mock.calls[0][0]).toContain('Ask a moderator')
    expect(router.currentRoute.value.fullPath).toBe('/person/6/edit')
    expect(wrapper.find('.mod-note').text()).toContain('Waiting for a moderator')
    expect(danger().exists()).toBe(false)
    expect(wrapper.text()).not.toContain('decided to keep')

    await wrapper.find('.mod-note__cancel').trigger('click')
    await flushPromises()
    expect(treeStore.cancelDeletion).toHaveBeenCalledWith(6)
    expect(wrapper.find('.mod-note').exists()).toBe(false)
    expect(danger().exists()).toBe(true)
  })

  it('an admin answers the request in the queue, not here', async () => {
    useAuthStore().user = { id: 2, role: 'admin' }
    treeStore.fetchPerson = vi.fn(async () => ({ ...live, deletion_requested: true }))
    await mountAt('/person/6/edit')
    expect(wrapper.find('.mod-note__cancel').exists()).toBe(false)
    expect(wrapper.find('.mod-note a').attributes('href')).toBe('/moderation?tab=deletions')
  })

  it('a real deletion leaves for the tree', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    useAuthStore().user = { id: 1, role: 'admin' }
    treeStore.fetchPerson = vi.fn(async () => ({ ...live }))
    treeStore.deletePerson = vi.fn(async () => false)
    await mountAt('/person/6/edit')
    await danger().trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/tree')
  })
})
