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
  props: ['initialData', 'initialParent', 'isEdit', 'loading', 'error', 'locked'],
  emits: ['submit', 'cancel', 'parent-change'],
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
      { path: '/tree/:id/family', name: 'tree-family', component: Blank },
      { path: '/moderation', name: 'moderation', component: Blank },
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

describe('EditPerson of a record in a request', () => {
  const LOCKED = 'Эта запись входит в заявку: отца, доступ и удаление меняют в панели семьи.'
  const kid = {
    id: 6, name: 'Абай', parent_id: 4, kind: 'person', gender: 'm', access: 'public', status: 'pending',
    created_by: 1, designation: 'би', reference: '', history: '', alt_name: null, in_request: true, request_mine: true,
  }
  const inRequest = () => Object.assign(new Error('409'), { response: { status: 409, data: { error: 'person in request' } } })
  const note = () => wrapper.find('.edit-person__locked')
  const open = (stubs = { PersonForm: RealPersonForm }) => mountAt('/person/6/edit', stubs)
  const save = async () => {
    await wrapper.find('form').trigger('submit')
    await flushPromises()
  }
  const isOff = (selector) => wrapper.find(selector).element.disabled

  beforeEach(() => {
    locale = 'ru'
    useAuthStore().user = { id: 1, role: 'user' }
    treeStore.fetchPerson = vi.fn(async () => ({ ...kid }))
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { id, name: 'Құнанбай', kind: 'person' } }))
  })

  it('the father, «Жена», the access and the deletion are closed, with the way to the family', async () => {
    await open()
    expect(wrapper.find('.person-picker').exists()).toBe(false)
    expect(wrapper.find('.selected-parent').text()).toContain('Құнанбай')
    expect(isOff('#person-is-wife')).toBe(true)
    expect(isOff('#person-access')).toBe(true)
    expect(wrapper.find('.danger-zone').exists()).toBe(false)
    expect(note().text()).toContain(LOCKED)
    expect(note().find('a').attributes('href')).toBe('/tree/4/family')
    expect(note().find('a').text()).toBe('Открыть семью: Құнанбай')
  })

  it('the name, the gender and the texts are saved, and only they are sent', async () => {
    await open()
    await wrapper.find('#person-name').setValue('Абай ақын')
    await wrapper.find('#person-is-daughter').setValue(true)
    await wrapper.find('#person-history').setValue('Тарих')
    await save()
    expect(treeStore.updatePerson).toHaveBeenCalledWith(6, {
      name: 'Абай ақын', gender: 'f', alt_name: '', designation: 'би', reference: '', history: 'Тарих',
    })
    expect(router.currentRoute.value.fullPath).toBe('/tree/6')
  })

  it('a father whom the author does not see: the family of the person', async () => {
    treeStore.fetchPersonResult = vi.fn(async () => ({ status: 'notFound', person: null }))
    await open()
    expect(note().find('a').attributes('href')).toBe('/tree/6/family')
    expect(note().find('a').text()).toBe('Открыть семью: Абай')
  })

  it('staff are sent to the request: the panel does not change people of others', async () => {
    useAuthStore().user = { id: 9, role: 'staff' }
    treeStore.fetchPerson = vi.fn(async () => ({ ...kid, request_mine: false }))
    await open()
    expect(isOff('#person-access')).toBe(true)
    expect(wrapper.find('.danger-zone').exists()).toBe(false)
    expect(note().text()).not.toContain('в панели семьи')
    expect(note().text()).toContain('после её решения')
    expect(note().find('a').attributes('href')).toBe('/moderation')
  })

  it('staff who sent the request themselves go to the family', async () => {
    useAuthStore().user = { id: 1, role: 'staff' }
    await open()
    expect(note().find('a').attributes('href')).toBe('/tree/4/family')
  })

  it('an editor who sent the request goes to the family', async () => {
    useAuthStore().user = { id: 8, role: 'user' }
    await open()
    expect(note().text()).toContain(LOCKED)
    expect(note().find('a').attributes('href')).toBe('/tree/4/family')
  })

  it.each([
    ['the creator, whose editor sent the request', { id: 1, role: 'user' }],
    ['an editor who did not send it', { id: 8, role: 'user' }],
  ])('%s has no place to go to', async (_, user) => {
    useAuthStore().user = user
    treeStore.fetchPerson = vi.fn(async () => ({ ...kid, request_mine: false }))
    await open()
    expect(note().text()).toContain('ещё на проверке')
    expect(note().find('a').exists()).toBe(false)
  })

  describe('under a mother', () => {
    const wife = { id: 40, name: 'Ұлжан', kind: 'wife', gender: 'f', parent_id: 4 }
    beforeEach(() => {
      treeStore.fetchPerson = vi.fn(async () => ({ ...kid, parent_id: 40 }))
    })

    it('the link opens her block and names her husband', async () => {
      treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: id === 40 ? wife : { id, name: 'Құнанбай', kind: 'person' } }))
      await open()
      expect(note().find('a').attributes('href')).toBe('/tree/40/family')
      expect(note().find('a').text()).toBe('Открыть семью: Құнанбай')
    })

    it('a husband who is not seen is «the husband»', async () => {
      treeStore.fetchPersonResult = vi.fn(async (id) => (id === 40 ? { status: 'ok', person: wife } : { status: 'notFound', person: null }))
      await open()
      expect(note().find('a').attributes('href')).toBe('/tree/40/family')
      expect(note().find('a').text()).toBe('Открыть семью мужа')
    })
  })

  it('without a request nothing is closed', async () => {
    treeStore.fetchPerson = vi.fn(async () => ({ ...kid, in_request: undefined }))
    await open()
    expect(note().exists()).toBe(false)
    expect(wrapper.find('.person-picker').exists()).toBe(true)
    expect(isOff('#person-access')).toBe(false)
    expect(wrapper.find('.danger-zone').exists()).toBe(true)
  })

  describe('that joined one while the page was open', () => {
    const moved = { ...kid, name: 'Абай (жаңа)', parent_id: 5 }
    beforeEach(() => {
      treeStore.fetchPerson = vi.fn(async () => ({ ...kid, gender: 'f', in_request: undefined, request_mine: undefined }))
      treeStore.fetchPersonResult = vi.fn(async (id) => ({
        status: 'ok',
        person: id === 6 ? { ...moved, gender: 'f' } : { id, name: id === 5 ? 'Ысқақ' : 'Құнанбай', kind: 'person' },
      }))
    })

    it('a refused save keeps what was typed, closes the rest as it is now, and the next one goes through', async () => {
      treeStore.updatePerson = vi.fn().mockRejectedValueOnce(inRequest()).mockResolvedValue({})
      await open()
      await wrapper.find('#person-name').setValue('Абай ақын')
      await wrapper.find('#person-history').setValue('Тарих')
      await wrapper.find('#person-access').setValue('private')
      await wrapper.find('#person-is-wife').setValue(true)
      await save()

      expect(wrapper.find('form [role="alert"]').text()).toBe(messages.ru.person.joinedRequest)
      expect(router.currentRoute.value.fullPath).toBe('/person/6/edit')
      expect(note().text()).toContain(LOCKED)
      expect(note().find('a').attributes('href')).toBe('/tree/5/family')
      expect(wrapper.find('.selected-parent').text()).toContain('Ысқақ')
      expect(wrapper.find('#person-access').element.value).toBe('public')
      expect(wrapper.find('#person-is-wife').element.checked).toBe(false)
      expect(isOff('#person-access')).toBe(true)

      await save()
      // «Жена» had cleared «Дочь»: she must not become a son.
      expect(treeStore.updatePerson.mock.calls[1]).toEqual([6, {
        name: 'Абай ақын', gender: 'f', alt_name: '', designation: 'би', reference: '', history: 'Тарих',
      }])
      expect(router.currentRoute.value.fullPath).toBe('/tree/6')
    })

    it('the father cannot be read again: the one shown stays', async () => {
      treeStore.updatePerson = vi.fn().mockRejectedValue(inRequest())
      await open()
      treeStore.fetchPersonResult = vi.fn(async (id) => (id === 6 ? { status: 'ok', person: { ...kid, gender: 'f' } } : { status: 'error', person: null }))
      await save()
      expect(note().find('a').attributes('href')).toBe('/tree/4/family')
      expect(note().find('a').text()).toBe('Открыть семью: Құнанбай')
      expect(wrapper.find('.selected-parent').text()).toContain('Құнанбай')
    })

    it('the record cannot be read again: it is closed all the same, and whose request it is stays unsaid', async () => {
      treeStore.updatePerson = vi.fn().mockRejectedValue(inRequest())
      await open()
      treeStore.fetchPersonResult = vi.fn(async () => ({ status: 'error', person: null }))
      await wrapper.find('#person-history').setValue('Тарих')
      await wrapper.find('#person-access').setValue('private')
      await save()
      expect(note().text()).toContain('ещё на проверке')
      expect(note().find('a').exists()).toBe(false)
      expect(wrapper.find('#person-history').element.value).toBe('Тарих')
      expect(wrapper.find('#person-access').element.value).toBe('public')
      expect(isOff('#person-access')).toBe(true)
    })

    it('a refused deletion: the explanation stands in its place and has the focus', async () => {
      vi.stubGlobal('confirm', () => true)
      treeStore.deletePerson = vi.fn().mockRejectedValue(inRequest())
      await open()
      document.body.appendChild(wrapper.element)
      await wrapper.find('#person-history').setValue('Тарих')
      await wrapper.find('.danger-zone .btn-danger').trigger('click')
      await flushPromises()
      expect(wrapper.find('.danger-zone').exists()).toBe(false)
      expect(note().text()).toContain(LOCKED)
      expect(document.activeElement).toBe(note().element)
      expect(wrapper.find('#person-history').element.value).toBe('Тарих')
      expect(wrapper.text()).not.toContain('person in request')
    })
  })
})

describe('EditPerson create under a person of an open request', () => {
  const inRequest = () => {
    throw Object.assign(new Error('409'), { response: { status: 409, data: { error: 'person in request' } } })
  }
  const note = () => wrapper.find('.edit-person__parent-locked')

  it('keeps what was typed, says why and sends the author to the panel of his family', async () => {
    useAuthStore().user = { id: 1, role: 'user' }
    treeStore.fetchPerson = vi.fn(async (id) => ({ id, name: 'Жаңа', kind: 'person', parent_id: 4 }))
    treeStore.createPerson = vi.fn(inRequest)
    // Read again after the answer: he has joined the author's request meanwhile.
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { id, name: 'Жаңа', kind: 'person', parent_id: 4, in_request: true, request_mine: true } }))
    await mountAt('/person/new?parent=9')
    expect(note().exists()).toBe(false)
    const form = wrapper.findComponent(PersonFormStub)
    form.vm.$emit('submit', { name: 'Немере', parent_id: 9 })
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/person/new?parent=9')
    // The same form, with all that was typed in it.
    expect(wrapper.findComponent(PersonFormStub).vm).toBe(form.vm)
    expect(form.props('error')).toContain('choose another father or mother')
    expect(note().text()).toContain('children are added to it in the family panel')
    expect(note().find('a').attributes('href')).toBe('/tree/9/family')
    expect(note().find('a').text()).toBe('Open the family: Жаңа')
  })

  it('a mother of a request: her husband’s family', async () => {
    useAuthStore().user = { id: 1, role: 'user' }
    treeStore.createPerson = vi.fn(inRequest)
    treeStore.fetchPersonResult = vi.fn(async (id) => ({
      status: 'ok',
      person: id === 9 ? { id, name: 'Айша', kind: 'wife', gender: 'f', parent_id: 4, in_request: true, request_mine: true } : { id, name: 'Сақаба', kind: 'person' },
    }))
    await mountAt('/person/new')
    wrapper.findComponent(PersonFormStub).vm.$emit('submit', { name: 'X', parent_id: 9 })
    await flushPromises()
    expect(note().find('a').attributes('href')).toBe('/tree/9/family')
    expect(note().find('a').text()).toBe('Open the family: Сақаба')
  })

  it('staff learn that the request is to be decided first; nobody else gets a link', async () => {
    useAuthStore().user = { id: 2, role: 'staff' }
    treeStore.createPerson = vi.fn(inRequest)
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { id, name: 'Жаңа', kind: 'person', in_request: true, request_mine: false } }))
    await mountAt('/person/new')
    wrapper.findComponent(PersonFormStub).vm.$emit('submit', { name: 'X', parent_id: 9 })
    await flushPromises()
    expect(note().text()).toContain('once it is decided')
    expect(note().find('a').attributes('href')).toBe('/moderation')

    useAuthStore().user = { id: 3, role: 'user' }
    await flushPromises()
    expect(note().text()).toContain('cannot be added to it yet')
    expect(note().find('a').exists()).toBe(false)
  })

  it('a chosen parent who is in a request is said at once; the next save starts afresh', async () => {
    useAuthStore().user = { id: 1, role: 'user' }
    treeStore.fetchPerson = vi.fn(async (id) => ({ id, name: 'Жаңа', kind: 'person', in_request: true, request_mine: true }))
    await mountAt('/person/new?parent=9')
    expect(note().find('a').attributes('href')).toBe('/tree/9/family')
    wrapper.findComponent(PersonFormStub).vm.$emit('submit', { name: 'X', parent_id: 12 })
    await flushPromises()
    expect(treeStore.createPerson).toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/tree/9')
  })
})

describe('EditPerson move under a person of an open request', () => {
  const inRequest = () => {
    throw Object.assign(new Error('409'), { response: { status: 409, data: { error: 'person in request' } } })
  }
  const note = () => wrapper.find('.edit-person__parent-locked')
  const form = () => wrapper.findComponent(PersonFormStub)

  beforeEach(() => {
    useAuthStore().user = { id: 1, role: 'user' }
    treeStore.fetchPerson = vi.fn(async (id) => ({ id, name: 'Бала', kind: 'person', parent_id: 4, created_by: 1 }))
    treeStore.updatePerson = vi.fn(inRequest)
    treeStore.fetchPersonResult = vi.fn(async (id) => ({
      status: 'ok',
      person: id === 9 ? { id, name: 'Жаңа', kind: 'person', in_request: true, request_mine: true } : { id, name: id === 6 ? 'Бала' : 'Әке', kind: 'person', parent_id: 4 },
    }))
  })

  it('a new parent of a request: the form stays as typed, the note sends to his panel', async () => {
    await mountAt('/person/6/edit')
    const was = form().vm
    form().vm.$emit('submit', { name: 'Бала', parent_id: 9 })
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/person/6/edit')
    expect(form().vm).toBe(was)
    expect(form().props('error')).toContain('choose another father or mother')
    expect(form().props('locked')).toBe(false)
    expect(note().find('a').attributes('href')).toBe('/tree/9/family')
    expect(wrapper.find('.danger-zone').exists()).toBe(true)
  })

  it('another parent chosen: the note and its error go', async () => {
    await mountAt('/person/6/edit')
    form().vm.$emit('submit', { name: 'Бала', parent_id: 9 })
    await flushPromises()
    form().vm.$emit('parent-change', 12)
    await flushPromises()
    expect(note().exists()).toBe(false)
    expect(form().props('error')).toBe(null)
  })

  it('the record itself has joined a request: as before', async () => {
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { id, name: 'Бала', kind: 'person', parent_id: 4, in_request: id === 6, request_mine: true } }))
    await mountAt('/person/6/edit')
    form().vm.$emit('submit', { name: 'Бала', parent_id: 9 })
    await flushPromises()
    expect(form().props('error')).toContain('became part of a request')
    expect(form().props('locked')).toBe(true)
    expect(note().exists()).toBe(false)
  })
})

describe('EditPerson create: another parent chosen', () => {
  it('takes away the note of the one in a request', async () => {
    useAuthStore().user = { id: 1, role: 'user' }
    treeStore.fetchPerson = vi.fn(async (id) => ({ id, name: 'Жаңа', kind: 'person', in_request: true, request_mine: true }))
    await mountAt('/person/new?parent=9')
    expect(wrapper.find('.edit-person__parent-locked').exists()).toBe(true)
    wrapper.findComponent(PersonFormStub).vm.$emit('parent-change', 12)
    await flushPromises()
    expect(wrapper.find('.edit-person__parent-locked').exists()).toBe(false)
  })
})
