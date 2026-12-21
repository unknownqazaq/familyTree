/**
 * TreePage wiring with stubbed store loaders: selection races (focusSeq),
 * not-found, delete. Layout and canvas internals are covered elsewhere.
 */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import api from '../api'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { useTreeStore } from '../stores/tree'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'
import { SHEET_H } from '../utils/treeNav'
import TreePage from '../views/TreePage.vue'
import TreeCanvas from '../components/tree/TreeCanvas.vue'
import FamilyPanel from '../components/family/FamilyPanel.vue'
import { routes } from '../router'
import { LAYOUT } from '../utils/treeLayout.js'
import { persons as fixture, loadedParentIds as fixtureLoaded, GRANDCHILD_IDS } from './fixtures/shejireTree.js'
import * as wives from './fixtures/wivesTree.js'

const Blank = { template: '<div />' }
const SENT = 'The request was sent. The answer will be in «My requests».'

let wrapper
let router
let treeStore
let pending

function deferredLoadFocus() {
  pending = new Map()
  return vi.fn(
    (id) =>
      new Promise((resolve) => {
        pending.set(id, resolve)
      }),
  )
}
const resolveFocus = async (id, value = treeStore.persons.find((p) => p.id === id) ?? null) => {
  pending.get(id)(value)
  await flushPromises()
}

async function mountAt(path) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tree', name: 'tree', component: Blank },
      { path: '/tree/:id', name: 'tree-person', component: Blank },
      { path: '/tree/:id/family', name: 'tree-family', component: Blank },
      { path: '/login', name: 'login', component: Blank },
      { path: '/requests', name: 'my-requests', component: Blank },
      { path: '/moderation', name: 'moderation', component: Blank },
      { path: '/broken', name: 'broken', component: () => Promise.reject(new Error('chunk is gone')) },
      { path: '/person/new', name: 'new-person', component: Blank },
      { path: '/person/:id', name: 'person-profile', component: Blank },
      { path: '/person/:id/edit', name: 'edit-person', component: Blank },
    ],
  })
  router.push(path)
  await router.isReady()
  wrapper = mount(TreePage, {
    global: {
      plugins: [router, createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const canvasSelectedId = () => wrapper.findComponent(TreeCanvas).props('selectedId')
const cardName = () => wrapper.find('.selected-card h2')
const navigate = async (path) => {
  await router.replace(path)
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  treeStore = useTreeStore()
  treeStore.fetchRoots = vi.fn(async () => {
    treeStore.persons = fixture.map((p) => ({ ...p }))
    treeStore.loadedParentIds = new Set(fixtureLoaded)
  })
  treeStore.loadFocus = deferredLoadFocus()
  treeStore.loadDescendantCount = vi.fn(async () => {})
  treeStore.fetchNodeChildren = vi.fn(async () => {})
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('TreePage selection', () => {
  it('loads roots, then the route person, and shows it in the card and breadcrumb', async () => {
    await mountAt('/tree/6')
    expect(treeStore.fetchRoots).toHaveBeenCalledTimes(1)
    expect(treeStore.loadFocus).toHaveBeenCalledWith(6)
    expect(wrapper.find('.selected-card [role="progressbar"]').exists()).toBe(true)

    await resolveFocus(6)
    expect(canvasSelectedId()).toBe(6)
    expect(cardName().text()).toBe('Сақаба')
    expect(wrapper.find('.selected-card [role="progressbar"]').exists()).toBe(false)
    expect(useUiStore().breadcrumb.map((c) => c.id)).toEqual([1, 2, 4, 6])
  })

  it('a pill click replaces the route with the clicked person', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    wrapper.findComponent(TreeCanvas).vm.$emit('select', 4)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/tree/4')
    expect(treeStore.loadFocus).toHaveBeenLastCalledWith(4)
  })

  it('select A then B: a late A does not override B (B resolves first)', async () => {
    await mountAt('/tree')
    await navigate('/tree/4')
    await navigate('/tree/6')
    await resolveFocus(6)
    await resolveFocus(4)
    expect(canvasSelectedId()).toBe(6)
    expect(cardName().text()).toBe('Сақаба')
    expect(router.currentRoute.value.fullPath).toBe('/tree/6')
  })

  it('select A then B: A resolving first is ignored while B is still loading', async () => {
    await mountAt('/tree')
    await navigate('/tree/4')
    await navigate('/tree/6')
    await resolveFocus(4)
    expect(canvasSelectedId()).toBe(null)
    expect(wrapper.find('.selected-card [role="progressbar"]').exists()).toBe(true)
    await resolveFocus(6)
    expect(canvasSelectedId()).toBe(6)
  })

  it('/tree/:id that cannot be loaded: «not found» card, roots still visible, no endless loading', async () => {
    await mountAt('/tree/999999')
    await resolveFocus(999999, null)
    expect(wrapper.find('.selected-card [role="alert"]').text()).toBe('Person not found or hidden')
    expect(wrapper.find('.selected-card [role="progressbar"]').exists()).toBe(false)
    expect(wrapper.find('[data-node-id="1"]').exists()).toBe(true)
    expect(wrapper.find('[data-node-id="9"]').exists()).toBe(true)
    expect(canvasSelectedId()).toBe(null)
  })

  it('a non-numeric id is «not found» without a request', async () => {
    await mountAt('/tree/abc')
    expect(treeStore.loadFocus).not.toHaveBeenCalled()
    expect(wrapper.find('.selected-card [role="alert"]').exists()).toBe(true)
  })

  it('going back to /tree clears the selection and the card', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    await navigate('/tree')
    expect(canvasSelectedId()).toBe(null)
    expect(wrapper.find('.selected-card').exists()).toBe(false)
    expect(useUiStore().breadcrumb).toEqual([])
  })

  it('clears the breadcrumb on unmount', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    wrapper.unmount()
    wrapper = null
    expect(useUiStore().breadcrumb).toEqual([])
  })
})

describe('TreePage without a selection', () => {
  const ROOT_IDS = [1, 9]
  // Roots only; children arrive through fetchNodeChildren.
  beforeEach(() => {
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.persons = fixture.filter((p) => p.parent_id == null).map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set()
    })
    treeStore.fetchNodeChildren = vi.fn(async (parentId) => {
      const kids = fixture.filter((p) => p.parent_id === parentId).map((p) => ({ ...p }))
      treeStore.persons = [...treeStore.persons, ...kids]
      treeStore.loadedParentIds = new Set([...treeStore.loadedParentIds, parentId])
    })
  })

  it('/tree loads and shows the children of every root', async () => {
    await mountAt('/tree')
    expect(treeStore.fetchNodeChildren.mock.calls.map(([id]) => id).sort()).toEqual(ROOT_IDS)
    expect(wrapper.find('[data-node-id="2"]').exists()).toBe(true)
    expect(wrapper.find('[data-node-id="3"]').exists()).toBe(true)
    expect(wrapper.find('[data-node-id="4"]').exists()).toBe(false)
  })

  it('a not-found id also shows the roots with their children', async () => {
    await mountAt('/tree/999999')
    expect(treeStore.fetchNodeChildren).not.toHaveBeenCalled()
    await resolveFocus(999999, null)
    expect(treeStore.fetchNodeChildren.mock.calls.map(([id]) => id).sort()).toEqual(ROOT_IDS)
    expect(wrapper.find('[data-node-id="2"]').exists()).toBe(true)
    expect(wrapper.find('.selected-card [role="alert"]').exists()).toBe(true)
  })

  it('a found selection does not load root children', async () => {
    await mountAt('/tree/1')
    await resolveFocus(1)
    expect(treeStore.fetchNodeChildren).not.toHaveBeenCalled()
  })
})

describe('TreePage share', () => {
  it('on desktop copies the /tree/:id link (even if a share sheet exists) and shows a toast', async () => {
    const share = vi.fn()
    const writeText = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { ...globalThis.navigator, share, clipboard: { writeText } })
    try {
      await mountAt('/tree/6')
      await resolveFocus(6)
      await wrapper.find('.tree-fab__toggle').trigger('click')
      const shareBtn = wrapper.findAll('.tree-fab__action').find((b) => b.text() === 'Share lineage')
      await shareBtn.trigger('click')
      await flushPromises()
      expect(share).not.toHaveBeenCalled()
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/tree/6`)
      expect(wrapper.find('.tree-page__toast-region').text()).toBe('Link copied')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('TreePage empty tree', () => {
  it('shows the empty state with «Add first person» for a signed-in user', async () => {
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.persons = []
    })
    useAuthStore().token = 'x'
    await mountAt('/tree')
    expect(wrapper.text()).toContain('No persons in the tree yet.')
    expect(wrapper.find('a[href="/person/new"]').text()).toBe('Add First Person')
    expect(wrapper.findComponent(TreeCanvas).exists()).toBe(false)
  })
})

describe('TreePage delete', () => {
  async function openDeleteDialog(role = 'admin', text = '"Сақаба" will be deleted; their children become roots.') {
    useAuthStore().user = { id: 1, role } // creator of every fixture person
    await mountAt('/tree/6')
    await resolveFocus(6)
    await wrapper.find('.selected-card button[aria-label="More"]').trigger('click')
    await wrapper.find('.selected-card__menu-item--danger').trigger('click')
    await flushPromises()
    const dialog = wrapper.find('[role="dialog"]')
    expect(dialog.exists()).toBe(true)
    expect(dialog.text()).toContain(text)
    return dialog
  }
  const confirm = () => wrapper.findAll('.confirm-actions button')[1]

  it('deletes, drops the person, turns its children into roots, and moves to the parent', async () => {
    treeStore.deletePerson = vi.fn().mockResolvedValue()
    await openDeleteDialog()
    await confirm().trigger('click')
    await flushPromises()

    expect(treeStore.deletePerson).toHaveBeenCalledWith(6)
    const byId = new Map(treeStore.persons.map((p) => [p.id, p]))
    expect(byId.has(6)).toBe(false)
    for (const id of GRANDCHILD_IDS) expect(byId.get(id)?.parent_id).toBeNull()
    expect(router.currentRoute.value.fullPath).toBe('/tree/4')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(treeStore.loadFocus).toHaveBeenLastCalledWith(4)
  })

  it('the author of a public record sends a request: nothing disappears', async () => {
    treeStore.deletePerson = vi.fn().mockResolvedValue(true)
    await openDeleteDialog('user', 'a moderator will decide')
    expect(confirm().text()).toBe('Ask to delete')
    await confirm().trigger('click')
    await flushPromises()
    expect(treeStore.persons.some((p) => p.id === 6)).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/tree/6')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.find('.tree-page__toast').text()).toContain('sent to a moderator')
  })

  it('a 403 keeps the dialog open with «not allowed» and changes nothing', async () => {
    treeStore.deletePerson = vi.fn().mockRejectedValue({ response: { status: 403 } })
    await openDeleteDialog()
    await confirm().trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="dialog"] [role="alert"]').text()).toBe('You are not allowed to perform this action')
    expect(treeStore.persons.some((p) => p.id === 6)).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/tree/6')
  })

  it('«Cancel» closes the dialog without deleting and returns focus to «⋯»', async () => {
    treeStore.deletePerson = vi.fn()
    await openDeleteDialog()
    expect(document.activeElement).toBe(wrapper.findAll('.confirm-actions button')[0].element)
    await wrapper.findAll('.confirm-actions button')[0].trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(treeStore.deletePerson).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(wrapper.find('.selected-card button[aria-label="More"]').element)
  })

  it('a 409 «person has wives» explains it, keeps the dialog and does not remove the person', async () => {
    treeStore.deletePerson = vi.fn().mockRejectedValue({ response: { status: 409, data: { error: 'person has wives' } } })
    const removeSpy = vi.spyOn(treeStore, 'removePersonFromStore')
    await openDeleteDialog()
    await confirm().trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="dialog"] [role="alert"]').text()).toBe('Delete or move his wives first')
    expect(removeSpy).not.toHaveBeenCalled()
    expect(treeStore.persons.some((p) => p.id === 6)).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/tree/6')
  })

  it.each([
    ['the author goes to the family where the person is a row', { id: 1, role: 'user' }, true, '/tree/4/family', 'in the family panel'],
    ['an admin goes to the request', { id: 9, role: 'admin' }, false, '/moderation', 'once it is decided'],
  ])('a 409 «person in request»: %s', async (_, user, mine, href, text) => {
    treeStore.deletePerson = vi.fn().mockRejectedValue({ response: { status: 409, data: { error: 'person in request' } } })
    // Whose request it is comes with the record read again.
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { ...treeStore.persons.find((p) => p.id === id), in_request: true, request_mine: mine } }))
    useAuthStore().user = user
    // The family panel opens behind the link.
    const get = vi.spyOn(api, 'get').mockRejectedValue({ response: { status: 404 } })
    onTestFinished(() => get.mockRestore())
    await mountAt('/tree/6')
    await resolveFocus(6)
    await wrapper.find('.selected-card button[aria-label="More"]').trigger('click')
    await wrapper.find('.selected-card__menu-item--danger').trigger('click')
    await flushPromises()
    await confirm().trigger('click')
    await flushPromises()
    const alert = wrapper.find('[role="dialog"] [role="alert"]')
    expect(alert.text()).toContain(text)
    expect(alert.find('a').attributes('href')).toBe(href)
    // Asking again would get the same answer.
    expect(wrapper.find('.confirm-actions .btn-danger').exists()).toBe(false)
    expect(wrapper.findAll('.confirm-actions button').map((b) => b.text())).toEqual(['Cancel'])
    await alert.find('a').trigger('click')
    await flushPromises()
    expect(wrapper.find('.confirm-panel').exists()).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe(href)
    expect(treeStore.persons.some((p) => p.id === 6)).toBe(true)
  })

  it('a 409 «person in request» of somebody else\'s request: the creator has no place to go to', async () => {
    treeStore.deletePerson = vi.fn().mockRejectedValue({ response: { status: 409, data: { error: 'person in request' } } })
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { ...treeStore.persons.find((p) => p.id === id), in_request: true } }))
    await openDeleteDialog('user', 'a moderator will decide')
    await confirm().trigger('click')
    await flushPromises()
    const alert = wrapper.find('[role="dialog"] [role="alert"]')
    expect(alert.text()).toBe(messages.en.person.lockedOther)
    expect(alert.find('a').exists()).toBe(false)
  })

  it('after the link to another family, closing the panel gives the focus to the card', async () => {
    treeStore.deletePerson = vi.fn().mockRejectedValue({ response: { status: 409, data: { error: 'person in request' } } })
    treeStore.fetchPersonResult = vi.fn(async (id) => ({ status: 'ok', person: { ...treeStore.persons.find((p) => p.id === id), in_request: true, request_mine: true } }))
    const get = vi.spyOn(api, 'get').mockRejectedValue({ response: { status: 404 } })
    onTestFinished(() => get.mockRestore())
    await openDeleteDialog()
    await confirm().trigger('click')
    await flushPromises()
    await wrapper.find('[role="dialog"] [role="alert"] a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/tree/4/family')
    await resolveFocus(4)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/tree/6'))
    await resolveFocus(6)
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.find('.selected-card__more-btn').element)
  })

  it('another failure shows «Could not delete»', async () => {
    treeStore.deletePerson = vi.fn().mockRejectedValue(new Error('network'))
    await openDeleteDialog()
    await confirm().trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="dialog"] [role="alert"]').text()).toBe('Could not delete')
  })

  it('the page unmounting while the delete is in flight does not navigate afterwards', async () => {
    let resolveDelete
    treeStore.deletePerson = vi.fn(() => new Promise((resolve) => (resolveDelete = resolve)))
    await openDeleteDialog()
    await confirm().trigger('click')
    const replace = vi.spyOn(router, 'replace')
    wrapper.unmount()
    wrapper = null
    resolveDelete()
    await flushPromises()
    expect(replace).not.toHaveBeenCalled()
    // the store still reflects the deletion (children re-parented)
    expect(treeStore.persons.some((p) => p.id === 6)).toBe(false)
  })

  it('a delete finishing after the user moved to another person does not pull the route back', async () => {
    let resolveDelete
    treeStore.deletePerson = vi.fn(() => new Promise((resolve) => (resolveDelete = resolve)))
    await openDeleteDialog()
    await confirm().trigger('click')
    await navigate('/tree/9')
    resolveDelete()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/tree/9')
    expect(treeStore.persons.some((p) => p.id === 6)).toBe(false)
  })

  it('a new selection closes the dialog and hides «⋯» until the person has loaded', async () => {
    treeStore.deletePerson = vi.fn()
    await openDeleteDialog()
    await navigate('/tree/4')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.find('.selected-card [role="progressbar"]').exists()).toBe(true)
    expect(wrapper.find('.selected-card button[aria-label="More"]').exists()).toBe(false)
    await resolveFocus(4)
    expect(wrapper.find('.selected-card button[aria-label="More"]').exists()).toBe(true)
  })
})

describe('TreePage load errors', () => {
  const retryBtn = () => wrapper.find('.selected-card__load-error button')

  it('children of the selection failed: the card keeps the person, says so, and «Retry» reloads', async () => {
    await mountAt('/tree/6')
    treeStore.loadedParentIds = new Set([1, 2, 4]) // children of 6 failed
    await resolveFocus(6)
    expect(cardName().text()).toBe('Сақаба')
    expect(wrapper.find('.selected-card__load-error').text()).toContain('Could not load children')
    expect(canvasSelectedId()).toBe(6)

    await retryBtn().trigger('click')
    await flushPromises()
    expect(treeStore.loadFocus).toHaveBeenCalledTimes(2)
    expect(treeStore.loadFocus).toHaveBeenLastCalledWith(6)
    treeStore.loadedParentIds = new Set([1, 2, 4, 6])
    await resolveFocus(6)
    expect(wrapper.find('.selected-card__load-error').exists()).toBe(false)
  })

  it('a failing ancestor children request is reported too', async () => {
    await mountAt('/tree/6')
    treeStore.loadedParentIds = new Set([1, 4, 6])
    await resolveFocus(6)
    expect(wrapper.find('.selected-card__load-error').exists()).toBe(true)
  })

  it('roots failed to load: an error with «Retry», not the empty tree', async () => {
    let fail = true
    treeStore.fetchRoots = vi.fn(async () => {
      if (fail) {
        treeStore.error = 'boom'
        return
      }
      treeStore.error = null
      treeStore.persons = fixture.map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set(fixtureLoaded)
    })
    useAuthStore().token = 'x'
    await mountAt('/tree')
    expect(wrapper.text()).toContain('Could not load the tree')
    expect(wrapper.text()).not.toContain('No persons in the tree yet.')
    expect(wrapper.find('a[href="/person/new"]').exists()).toBe(false)

    fail = false
    await wrapper.find('.tree-page__status button').trigger('click')
    await flushPromises()
    expect(treeStore.fetchRoots).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('Could not load the tree')
    expect(wrapper.find('[data-node-id="1"]').exists()).toBe(true)
  })

  it('children of a root failed on /tree: card with «Retry» that reloads them', async () => {
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.persons = fixture.filter((p) => p.parent_id == null).map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set()
    })
    let fail = true
    treeStore.fetchNodeChildren = vi.fn(async (parentId) => {
      if (fail && parentId === 1) throw new Error('boom')
      const kids = fixture.filter((p) => p.parent_id === parentId).map((p) => ({ ...p }))
      treeStore.persons = [...treeStore.persons, ...kids]
      treeStore.loadedParentIds = new Set([...treeStore.loadedParentIds, parentId])
    })
    await mountAt('/tree')
    expect(wrapper.find('.selected-card__load-error').text()).toContain('Could not load children')
    expect(wrapper.find('[data-node-id="2"]').exists()).toBe(false)

    fail = false
    await retryBtn().trigger('click')
    await flushPromises()
    expect(wrapper.find('.selected-card__load-error').exists()).toBe(false)
    expect(wrapper.find('.selected-card').exists()).toBe(false)
    expect(wrapper.find('[data-node-id="2"]').exists()).toBe(true)
  })
})

describe('TreePage sheet height', () => {
  it('starts --sheet-h at SHEET_H, until the sheet is measured', async () => {
    await mountAt('/tree')
    expect(wrapper.find('.tree-page').element.style.getPropertyValue('--sheet-h')).toBe(`${SHEET_H}px`)
  })
})


describe('TreePage after a user change (store reset)', () => {
  it('a logout while mounted drops the old records and reloads the roots and the selection', async () => {
    const auth = useAuthStore()
    auth.token = 'token'
    auth.user = { id: 1, role: 'user' }
    await mountAt('/tree/6')
    await resolveFocus(6)
    expect(cardName().text()).toBe('Сақаба')

    // Anonymous: the roots come back without the selection's branch for now.
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.persons = fixture.filter((p) => p.parent_id == null).map((p) => ({ ...p }))
    })
    auth.logout()
    await flushPromises()
    expect(treeStore.fetchRoots).toHaveBeenCalledTimes(1)
    expect(treeStore.loadFocus).toHaveBeenCalledTimes(2)
    expect(treeStore.loadFocus).toHaveBeenLastCalledWith(6)
    // Nothing of the old selection while it reloads.
    expect(canvasSelectedId()).toBe(null)
    expect(wrapper.find('[data-node-id="6"]').exists()).toBe(false)
    expect(wrapper.find('.selected-card h2').exists()).toBe(false)
    expect(wrapper.find('.selected-card [role="progressbar"]').exists()).toBe(true)

    await resolveFocus(6, null)
    expect(wrapper.find('.selected-card [role="alert"]').text()).toBe('Person not found or hidden')
    expect(wrapper.find('[data-node-id="1"]').exists()).toBe(true)
  })

  it('a selection in flight during the reset does not apply afterwards', async () => {
    await mountAt('/tree/6')
    const oldResolve = pending.get(6)
    const oldPerson = treeStore.persons.find((p) => p.id === 6)
    treeStore.reset()
    await flushPromises()
    oldResolve(oldPerson)
    await flushPromises()
    expect(canvasSelectedId()).toBe(null)
    expect(wrapper.find('.selected-card [role="progressbar"]').exists()).toBe(true)
    await resolveFocus(6)
    expect(canvasSelectedId()).toBe(6)
  })

  it('a reset during the first roots load: one reload, no empty state', async () => {
    let releaseFirst
    let first = true
    treeStore.fetchRoots = vi.fn(async () => {
      if (first) {
        first = false
        await new Promise((r) => (releaseFirst = r))
        return // a stale answer: the real store drops it
      }
      treeStore.persons = fixture.map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set(fixtureLoaded)
    })
    await mountAt('/tree/6')
    treeStore.reset()
    await flushPromises()
    releaseFirst()
    await flushPromises()
    expect(treeStore.fetchRoots).toHaveBeenCalledTimes(2)
    expect(treeStore.loadFocus).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).not.toContain('No persons in the tree yet.')
    await resolveFocus(6)
    expect(cardName().text()).toBe('Сақаба')
  })
})

describe('TreePage with branch mothers', () => {
  beforeEach(() => {
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.persons = wives.persons.map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set(wives.loadedParentIds)
    })
  })

  it('/tree/103 (a wife): her husband is the selected pill, her label is selected, the card shows her', async () => {
    await mountAt('/tree/103')
    await resolveFocus(103)
    expect(canvasSelectedId()).toBe(96)
    expect(wrapper.find('[data-node-id="96"]').classes()).toContain('pill--selected')
    expect(wrapper.find('[data-node-id="103"]').exists()).toBe(false)
    const label = wrapper.find('[data-mother-id="103"]')
    expect(label.classes()).toContain('mother-label--selected')
    expect(label.attributes('href')).toBe('/person/103')
    expect(label.text()).toBe('Күнбөпе — branch mother')
    expect(wrapper.find('[data-mother-id="107"]').classes()).not.toContain('mother-label--selected')
    expect(cardName().text()).toBe('Күнбөпе')
    expect(wrapper.find('.selected-card').text()).toContain('branch mother')
    expect(wrapper.find('.selected-card').text()).not.toContain('Generation')
  })

  it("a wife's sons that failed to load are reported like a failed path node", async () => {
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.persons = wives.persons.map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set([...wives.loadedParentIds].filter((id) => id !== 113))
    })
    await mountAt('/tree/201')
    await resolveFocus(201)
    expect(wrapper.find('.selected-card').text()).toContain(messages.en.tree.childrenLoadFailed)
  })

  it('a son selected: generation counts without the wife, the label is on the path', async () => {
    await mountAt('/tree/201')
    await resolveFocus(201)
    expect(canvasSelectedId()).toBe(201)
    expect(wrapper.find('.selected-card').text()).toContain('Generation 3')
    expect(wrapper.find('[data-mother-id="103"]').classes()).toContain('mother-label--path')
    // the breadcrumb lists people only: no Күнбөпе between the husband and the son
    expect(useUiStore().breadcrumb.map((c) => c.id)).toEqual([95, 96, 201])
    expect(wrapper.findAll('.tree-canvas__generation').map((w) => w.text())).toEqual([
      'Generation 1',
      'Generation 2',
      'Generation 3',
    ])
  })
})

describe('TreePage — Tree A label strip and column widths', () => {
  const originalWidth = window.innerWidth
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
  })

  it('reserves the generation label strip at the top of the fit', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    expect(wrapper.findComponent(TreeCanvas).props('insets').top).toBeGreaterThanOrEqual(LAYOUT.labelStripH)
  })

  it('desktop columns are at least minPillW wide; a narrow viewport passes a smaller minimum', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    await mountAt('/tree/6')
    await resolveFocus(6)
    const desktop = wrapper.findComponent(TreeCanvas).props('layout').columns
    desktop.forEach((c) => expect(c.w).toBeGreaterThanOrEqual(LAYOUT.minPillW))
    wrapper.unmount()

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    await mountAt('/tree/6')
    await resolveFocus(6)
    const phone = wrapper.findComponent(TreeCanvas).props('layout').columns
    expect(phone.some((c) => c.w < LAYOUT.minPillW)).toBe(true)
    phone.forEach((c) => expect(c.w).toBeGreaterThanOrEqual(LAYOUT.phoneMinPillW))
  })
})

describe('TreePage — selected card', () => {
  const originalWidth = window.innerWidth
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
  })

  it('asks the store for the descendants count of the selection and shows it', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    expect(treeStore.loadDescendantCount).toHaveBeenCalledWith(6)
    expect(wrapper.find('.selected-card__counts').text()).not.toContain('descendant')
    treeStore.persons = treeStore.persons.map((p) => (p.id === 6 ? { ...p, descendants_count: 53 } : p))
    await flushPromises()
    expect(wrapper.find('.selected-card__counts').text()).toContain('53 descendants')
  })

  it('reserves the card width (210 + margins) at the right of the fit', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    await mountAt('/tree/6')
    await resolveFocus(6)
    expect(wrapper.findComponent(TreeCanvas).props('insets').right).toBe(250)
  })

  it('the phone sheet ↗ shares like the FAB', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    const share = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: share } })
    await mountAt('/tree/6')
    await resolveFocus(6)
    await wrapper.find('.selected-card button[aria-label="Share lineage"]').trigger('click')
    await flushPromises()
    expect(share).toHaveBeenCalledWith(expect.stringContaining('/tree/6'))
  })
})

describe('TreePage — several open branches', () => {
  // Арғын (5) and Ұлы жүз (3) have children that load on demand.
  const extra = [
    { id: 50, name: 'Қуандық', parent_id: 5, has_children: false, access: 'public', status: 'published', created_by: 1 },
    { id: 30, name: 'Дулат', parent_id: 3, has_children: false, access: 'public', status: 'published', created_by: 1 },
  ]
  const originalWidth = window.innerWidth
  const setWidth = (value) => Object.defineProperty(window, 'innerWidth', { configurable: true, value })
  afterEach(() => setWidth(originalWidth))

  let failing
  const loadChildren = (id) => {
    if (failing.has(id) || treeStore.loadedParentIds.has(id)) return
    const have = new Set(treeStore.persons.map((p) => p.id))
    treeStore.persons = [...treeStore.persons, ...extra.filter((p) => p.parent_id === id && !have.has(p.id))]
    treeStore.loadedParentIds = new Set([...treeStore.loadedParentIds, id])
  }
  beforeEach(() => {
    setWidth(1600) // room for every column: no folded ancestors
    failing = new Set()
    treeStore.loadFocus = vi.fn(async (id) => {
      loadChildren(id)
      return treeStore.persons.find((p) => p.id === id) ?? null
    })
  })
  const shown = (id) => wrapper.find(`[data-node-id="${id}"]`).exists()
  const tap = async (id) => {
    await wrapper.find(`[data-node-id="${id}"]`).trigger('click')
    await flushPromises()
  }
  const fabLabels = async () => {
    await wrapper.find('.tree-fab__toggle').trigger('click')
    return wrapper.findAll('.tree-fab__label').map((l) => l.text())
  }

  it('a click on a closed person selects and opens; the other branches stay', async () => {
    await mountAt('/tree/6')
    await tap(5)
    expect(canvasSelectedId()).toBe(5)
    expect(shown(50)).toBe(true)
    expect(shown(100)).toBe(true)
    await tap(3)
    expect([shown(30), shown(50), shown(100)]).toEqual([true, true, true])
  })

  it('a click on an open person first selects, the next one closes, the third reopens', async () => {
    await mountAt('/tree/6')
    await tap(5)
    await tap(4)
    expect(canvasSelectedId()).toBe(4)
    expect(shown(6)).toBe(true)
    await tap(4)
    expect(canvasSelectedId()).toBe(4)
    expect(router.currentRoute.value.fullPath).toBe('/tree/4')
    expect(shown(6)).toBe(false)
    expect(shown(50)).toBe(true)
    await tap(4)
    expect(shown(6)).toBe(true)
    expect(shown(100)).toBe(true) // the nested branch came back as it was
  })

  it('search or a link opens the line to the person and keeps the rest', async () => {
    await mountAt('/tree/5')
    await navigate('/tree/6')
    expect([shown(50), shown(100)]).toEqual([true, true])
  })

  it('quick clicks: the last one is selected, both branches open', async () => {
    treeStore.loadFocus = deferredLoadFocus()
    await mountAt('/tree/6')
    await resolveFocus(6)
    await tap(5)
    await tap(3)
    loadChildren(3)
    await resolveFocus(3)
    loadChildren(5)
    await resolveFocus(5)
    expect(canvasSelectedId()).toBe(3)
    expect([shown(30), shown(50), shown(100)]).toEqual([true, true, true])
  })

  it('children that failed to load: the card says so, the next click tries again', async () => {
    failing.add(5)
    await mountAt('/tree/6')
    await tap(5)
    expect(wrapper.find('.selected-card__load-error').exists()).toBe(true)
    expect(wrapper.find('[data-node-id="5"]').attributes('aria-expanded')).toBe('false')
    expect(shown(100)).toBe(true)
    failing.clear()
    await tap(5)
    expect(shown(50)).toBe(true)
    expect(wrapper.find('.selected-card__load-error').exists()).toBe(false)
  })

  it('«Collapse all» leaves only the line to the selection', async () => {
    await mountAt('/tree/6')
    expect(await fabLabels()).not.toContain('Collapse all')
    await wrapper.find('.tree-fab__toggle').trigger('click')
    await tap(5)
    await tap(3)
    expect(await fabLabels()).toContain('Collapse all')
    await wrapper.findAll('.tree-fab__action').find((b) => b.text() === 'Collapse all').trigger('click')
    await flushPromises()
    expect(canvasSelectedId()).toBe(3)
    expect([shown(30), shown(2), shown(50), shown(4), shown(100)]).toEqual([true, true, false, false, false])
    expect(await fabLabels()).not.toContain('Collapse all')
  })

  it('a user change forgets the open branches', async () => {
    await mountAt('/tree/5')
    await navigate('/tree/6')
    treeStore.reset()
    await flushPromises()
    expect(shown(100)).toBe(true)
    treeStore.persons = [...treeStore.persons, extra[0]]
    await flushPromises()
    expect(shown(50)).toBe(false)
  })

  it('a wife selected, then a click on her husband selects him and keeps his branch open', async () => {
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.persons = wives.persons.map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set(wives.loadedParentIds)
    })
    await mountAt('/tree/103')
    expect(shown(201)).toBe(true)
    await tap(96)
    expect(cardName().text()).toBe('18.Жанжігіт')
    expect(shown(201)).toBe(true)
    await tap(96)
    expect(shown(201)).toBe(false)
  })

  it('a click on the still selected person while another loads: the last click wins', async () => {
    treeStore.loadFocus = deferredLoadFocus()
    await mountAt('/tree/6')
    await resolveFocus(6)
    await tap(5)
    await tap(6)
    expect(router.currentRoute.value.fullPath).toBe('/tree/6')
    expect(shown(100)).toBe(true)
    await resolveFocus(5)
    await resolveFocus(6)
    expect(canvasSelectedId()).toBe(6)
    expect(shown(100)).toBe(true)
  })

  it('search for the person already selected opens their closed branch', async () => {
    await mountAt('/tree/6')
    await tap(6)
    expect(shown(100)).toBe(false)
    await router.push('/tree/6')
    await flushPromises()
    expect(shown(100)).toBe(true)
  })

  it('retry after the roots failed brings the open branches back, and says so when one fails', async () => {
    const roots = treeStore.fetchRoots
    await mountAt('/tree/5')
    await navigate('/tree/6')
    wrapper.unmount()
    // the page opens again with the old records, the roots request fails
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.error = 'boom'
    })
    await mountAt('/tree/6')
    await tap(5)
    await tap(3)
    treeStore.fetchRoots = vi.fn(async () => {
      treeStore.error = null
      treeStore.persons = fixture.filter((p) => p.parent_id == null).map((p) => ({ ...p }))
      treeStore.loadedParentIds = new Set()
    })
    const all = [...fixture, ...extra]
    const fetchKids = async (id) => {
      if (treeStore.loadedParentIds.has(id)) return
      if (failing.has(id)) throw new Error('boom')
      treeStore.persons = [...treeStore.persons, ...all.filter((p) => p.parent_id === id).map((p) => ({ ...p }))]
      treeStore.loadedParentIds = new Set([...treeStore.loadedParentIds, id])
    }
    treeStore.fetchNodeChildren = vi.fn(fetchKids)
    const retry = async () => {
      await wrapper.find('.selected-card__load-error button').trigger('click')
      await flushPromises()
    }
    failing.add(5) // a side branch
    await retry()
    expect([shown(30), shown(50), shown(100)]).toEqual([true, false, true])
    expect(wrapper.find('.selected-card__load-error').exists()).toBe(true)
    failing.clear()
    await retry()
    expect([shown(30), shown(50), shown(100)]).toEqual([true, true, true])
    expect(wrapper.find('.selected-card__load-error').exists()).toBe(false)
    treeStore.fetchRoots = roots
  })

  describe('camera', () => {
    const camera = () => wrapper.find('.tree-canvas__scene').attributes('style').match(/transform: ([^;]+)/)[1]
    const fitted = async () => {
      wrapper.findComponent(TreeCanvas).vm.fit()
      await flushPromises()
      return camera()
    }
    const mountSized = async (path) => {
      await mountAt(path)
      wrapper.find('.tree-canvas').element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1600, height: 800 })
      await fitted()
    }

    it('a click holds the view; a link to the same kind of place fits it', async () => {
      await mountSized('/tree/6')
      await tap(5)
      const held = camera()
      expect(await fitted()).not.toBe(held)
      await tap(3)
      await navigate('/tree/6')
      const byLink = camera()
      expect(await fitted()).toBe(byLink)
    })

    it('«Collapse all» fits the remaining line', async () => {
      await mountSized('/tree/6')
      await tap(5)
      await tap(3)
      await wrapper.find('.tree-fab__toggle').trigger('click')
      await wrapper.findAll('.tree-fab__action').find((b) => b.text() === 'Collapse all').trigger('click')
      await flushPromises()
      const collapsed = camera()
      expect(await fitted()).toBe(collapsed)
    })

    it('the card appearing after the first click does not refit the view', async () => {
      await mountSized('/tree')
      const spot = () => {
        const [x, y, scale] = camera().match(/-?[\d.]+/g).map(Number)
        const n = wrapper.findComponent(TreeCanvas).props('layout').nodes.find((c) => c.id === 2)
        return [n.x * scale + x, n.y * scale + y, scale].map((v) => Math.round(v * 1000) / 1000)
      }
      const before = spot()
      expect(wrapper.find('.selected-card').exists()).toBe(false)
      await tap(2)
      expect(wrapper.find('.selected-card').exists()).toBe(true)
      expect(spot()).toEqual(before)
    })

    it('search for a wife of the held husband fits the view', async () => {
      treeStore.fetchRoots = vi.fn(async () => {
        treeStore.persons = wives.persons.map((p) => ({ ...p }))
        treeStore.loadedParentIds = new Set(wives.loadedParentIds)
      })
      await mountSized('/tree/95')
      await tap(96)
      const held = camera()
      await navigate('/tree/103')
      const found = camera()
      expect(found).not.toBe(held)
      expect(await fitted()).toBe(found)
    })
  })

  describe('on a narrow screen', () => {
    beforeEach(() => setWidth(390))

    it('ancestors stay folded with one line open, unfold when that would hide a branch', async () => {
      await mountAt('/tree/6')
      expect(shown('collapsed')).toBe(true)
      await navigate('/tree/3')
      await navigate('/tree/6')
      expect(shown('collapsed')).toBe(false)
      expect([shown(30), shown(100)]).toEqual([true, true])
    })

    it('a phone shows the whole line: no folded ancestors, every generation is a column', async () => {
      const matchMedia = window.matchMedia
      window.matchMedia = (q) => ({ matches: q.includes('max-width: 640px'), addEventListener() {}, removeEventListener() {} })
      onTestFinished(() => { window.matchMedia = matchMedia })
      await mountAt('/tree/6')
      expect(shown('collapsed')).toBe(false)
      const layout = wrapper.findComponent(TreeCanvas).props('layout')
      expect(layout.nodes.some((n) => n.kind === 'collapsed')).toBe(false)
      expect(layout.nodes.find((n) => n.id === 6).depth).toBe(layout.columns.length - 2)
    })
  })
})

describe('TreePage with the family panel', () => {
  const head = { id: 6, name: 'Сақаба', parent_id: 4, kind: 'person', gender: 'm', access: 'public', status: 'published', children_count: 1 }
  const panel = () => wrapper.findComponent(FamilyPanel)
  const path = () => router.currentRoute.value.fullPath
  const go = async (to) => {
    await router.push(to)
    await flushPromises()
  }
  const type = async () => {
    await wrapper.find('.row__name input').setValue('Басқа')
  }
  const question = () => wrapper.find('.confirm-panel')

  beforeEach(() => {
    useAuthStore().token = 'x'
    useAuthStore().user = { id: 5, role: 'user' }
    vi.spyOn(api, 'get').mockImplementation(async () => ({
      data: {
        head, wives: [], children: [{ ...head, id: 100, name: 'Абай', parent_id: 6, children_count: 0 }], generation: 4, path: [],
        only_private: false, can_edit_head: false, request: null, changes: [], version: 'v1',
      },
      headers: {},
    }))
    treeStore.refreshChildren = vi.fn(async () => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('both routes are one page component, the panel needs an account', () => {
    const [person, family] = ['tree-person', 'tree-family'].map((name) => routes.find((r) => r.name === name))
    expect(family.component).toBe(person.component)
    expect(family.path).toBe('/tree/:id/family')
    expect(family.meta).toEqual({ fullscreen: true, requiresAuth: true })
  })

  it('/tree/6/family opens the panel over the selected person', async () => {
    await mountAt('/tree/6/family')
    await resolveFocus(6)
    expect(panel().props('personId')).toBe(6)
    expect(canvasSelectedId()).toBe(6)
    expect(cardName().text()).toBe('Сақаба')
  })

  it('opening and closing it neither reloads the tree nor moves it', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    const canvas = wrapper.findComponent(TreeCanvas).element
    await go('/tree/6/family')
    expect(panel().exists()).toBe(true)
    panel().vm.$emit('close')
    await flushPromises()
    await vi.waitFor(() => expect(path()).toBe('/tree/6'))
    expect(panel().exists()).toBe(false)
    expect(wrapper.findComponent(TreeCanvas).element).toBe(canvas)
    expect(treeStore.loadFocus).toHaveBeenCalledTimes(1)
    expect(treeStore.fetchRoots).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['«Edit descendants»', false, '/tree/6/family', '.selected-card__actions a[href="/tree/6/family"]'],
    ['«Add child» in «⋯»', true, '/tree/6/family?add=1', '.selected-card__more-btn'],
  ])('opened with %s of the card: closing gives the focus back to the card', async (_, inMenu, href, focused) => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    if (inMenu) await wrapper.find('.selected-card__more-btn').trigger('click')
    const link = wrapper.find(`.selected-card a[href="${href}"]`)
    link.element.focus()
    await link.trigger('click')
    await flushPromises()
    expect(path()).toBe(href)
    expect(panel().exists()).toBe(true)
    expect(wrapper.find('.selected-card__menu').exists()).toBe(false)
    expect(wrapper.find('.selected-card').element.contains(document.activeElement)).toBe(false)
    if (inMenu) await wrapper.findAll('.row__name input').at(-1).setValue('')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => expect(path()).toBe('/tree/6'))
    expect(panel().exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.find(focused).element)
  })

  it('opened from the profile: closing goes back there', async () => {
    await mountAt('/person/6')
    await go('/tree/6/family')
    panel().vm.$emit('close')
    await vi.waitFor(() => expect(path()).toBe('/person/6'))
  })

  it('«Закрыть» goes back where it was opened, on a direct entry to the person', async () => {
    await mountAt('/tree/4')
    const back = vi.spyOn(router, 'back')
    await go('/tree/6/family')
    panel().vm.$emit('close')
    await vi.waitFor(() => expect(path()).toBe('/tree/4'))
    expect(back).toHaveBeenCalledTimes(1)
    wrapper.unmount()

    await mountAt('/tree/6/family')
    panel().vm.$emit('close')
    await vi.waitFor(() => expect(path()).toBe('/tree/6'))
  })

  it('after a save: only the changed families are read again, and it is said what happened', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    await go('/tree/6/family')
    panel().vm.$emit('saved', { requestId: 7, parentIds: [6, 4] })
    await vi.waitFor(() => expect(path()).toBe('/tree/6'))
    await flushPromises()
    expect(treeStore.refreshChildren.mock.calls).toEqual([[[6, 4]]])
    expect(wrapper.find('.tree-page__toast').text()).toBe(SENT)
    expect(wrapper.find('.tree-page__toast a').attributes('href')).toBe('/requests')
    expect(treeStore.loadFocus).toHaveBeenCalledTimes(1)

    await go('/tree/6/family')
    panel().vm.$emit('saved', { requestId: null, parentIds: [6] })
    await flushPromises()
    expect(wrapper.find('.tree-page__toast').text()).toBe(messages.en.family.saved)
  })

  it('the refresh leaves the person where they are on the screen; the card shows the new name', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    wrapper.find('.tree-canvas').element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1600, height: 800 })
    wrapper.findComponent(TreeCanvas).vm.fit()
    await go('/tree/6/family')
    const spot = () => {
      const style = wrapper.find('.tree-canvas__scene').attributes('style').match(/transform: ([^;]+)/)[1]
      const [x, y, scale] = style.match(/-?[\d.]+/g).map(Number)
      const n = wrapper.findComponent(TreeCanvas).props('layout').nodes.find((c) => c.id === 6)
      return [n.x * scale + x, n.y * scale + y, scale].map((v) => Math.round(v * 1000) / 1000)
    }
    const before = spot()
    treeStore.refreshChildren = vi.fn(async () => {
      treeStore.persons = treeStore.persons.map((p) => (p.id === 6 ? { ...p, name: 'Сақаба би' } : p))
        .concat([900, 901, 902].map((id) => ({ id, name: 'Жаңа бала', parent_id: 6, kind: 'person', gender: 'm' })))
    })
    panel().vm.$emit('saved', { requestId: null, parentIds: [6] })
    await vi.waitFor(() => expect(cardName().text()).toBe('Сақаба би'))
    expect(wrapper.find('[data-node-id="900"]').exists()).toBe(true)
    expect(spot()).toEqual(before)
  })

  it('the refresh failed: «Retry» reads the same families again', async () => {
    await mountAt('/tree/6')
    await resolveFocus(6)
    await go('/tree/6/family')
    treeStore.refreshChildren = vi.fn().mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue()
    panel().vm.$emit('saved', { requestId: 7, parentIds: [6] })
    await vi.waitFor(() => expect(wrapper.text()).toContain(messages.en.tree.childrenLoadFailed))
    await wrapper.findAll('button').find((b) => b.text() === messages.en.tree.retry).trigger('click')
    await flushPromises()
    expect(treeStore.refreshChildren.mock.calls).toEqual([[[6]], [[6]]])
  })

  it('leaving with edits asks, «Cancel» stays, the second time it goes', async () => {
    await mountAt('/tree/6')
    await go('/tree/6/family')
    await type()
    router.push('/person/100')
    await flushPromises()
    await vi.waitFor(() => expect(question().exists()).toBe(true))
    await question().findAll('button').find((b) => b.text() === messages.en.common.cancel).trigger('click')
    await flushPromises()
    expect(path()).toBe('/tree/6/family')
    router.push('/tree/100/family')
    await vi.waitFor(() => expect(question().exists()).toBe(true))
    await question().findAll('button').find((b) => b.text() === messages.en.family.close).trigger('click')
    await vi.waitFor(() => expect(path()).toBe('/tree/100/family'))
    expect(panel().props('personId')).toBe(100)
  })

  it('the link to the requests in the panel asks about the edits too', async () => {
    await mountAt('/tree/6/family')
    await type()
    await wrapper.find('.family__main').trigger('click')
    await wrapper.find('.family__foot a[href="/requests"]').trigger('click')
    await vi.waitFor(() => expect(question().exists()).toBe(true))
    expect(path()).toBe('/tree/6/family')
    await question().findAll('button').find((b) => b.text() === messages.en.family.close).trigger('click')
    await vi.waitFor(() => expect(path()).toBe('/requests'))
  })

  it('«Back» asks, «Forward» takes the question away and keeps the edits', async () => {
    await mountAt('/tree/6')
    await go('/tree/6/family')
    await type()
    router.back()
    await vi.waitFor(() => expect(question().exists()).toBe(true))
    router.forward()
    await vi.waitFor(() => expect(question().exists()).toBe(false))
    await flushPromises()
    expect(path()).toBe('/tree/6/family')
    expect(wrapper.find('.row__name input').element.value).toBe('Басқа')
    router.back()
    await vi.waitFor(() => expect(question().exists()).toBe(true))
    await question().findAll('button').find((b) => b.text() === messages.en.family.close).trigger('click')
    await vi.waitFor(() => expect(path()).toBe('/tree/6'))
  })

  it('closed, and the page behind it cannot be loaded: the panel is gone all the same', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await mountAt('/tree/6')
    router.options.history.push('/broken')
    await go('/tree/6/family')
    await type()
    await wrapper.find('.family__close').trigger('click')
    await question().findAll('button').find((b) => b.text() === messages.en.family.close).trigger('click')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(path()).toBe('/tree/6/family')
    expect(panel().exists()).toBe(false)
  })

  it('without edits it goes at once', async () => {
    await mountAt('/tree/6/family')
    await go('/person/100')
    expect(path()).toBe('/person/100')
  })

  it('?from of another request is another draft: asks before the edits go', async () => {
    await mountAt('/tree/6/family')
    await type()
    router.push('/tree/6/family?add=1') // the same draft
    await flushPromises()
    expect(question().exists()).toBe(false)
    expect(wrapper.find('.row__name input').element.value).toBe('Басқа')
    router.push('/tree/6/family?from=9')
    await vi.waitFor(() => expect(question().exists()).toBe(true))
    expect(path()).toBe('/tree/6/family?add=1')
    await question().findAll('button').find((b) => b.text() === messages.en.family.close).trigger('click')
    await vi.waitFor(() => expect(path()).toBe('/tree/6/family?from=9'))
    expect(wrapper.find('.row__name input').element.value).toBe('Абай')
  })

  describe('leaving while the edits are being sent', () => {
    let answer
    let refuse
    const start = async () => {
      await type()
      vi.spyOn(api, 'put').mockImplementation(() => new Promise((resolve, reject) => { answer = resolve; refuse = reject }))
      await wrapper.find('.family__main').trigger('click')
      await wrapper.find('.family__main').trigger('click')
      await flushPromises()
    }
    const saved = { data: { request_id: 7, created: {} } }

    it('«Back» waits for the answer, then goes there once, with the toast and a fresh tree', async () => {
      await mountAt('/tree/4')
      await go('/tree/6')
      await go('/tree/6/family')
      await start()
      const steps = vi.spyOn(router.options.history, 'go')
      router.back()
      await flushPromises()
      expect(question().exists()).toBe(false)
      expect(panel().exists()).toBe(true)
      answer(saved)
      await vi.waitFor(() => expect(panel().exists()).toBe(false))
      await flushPromises()
      expect(steps).toHaveBeenCalledTimes(1) // the author's own, no second step back
      expect(path()).toBe('/tree/6')
      expect(wrapper.find('.tree-page__toast').text()).toBe(SENT)
      expect(treeStore.refreshChildren).toHaveBeenCalledTimes(1)
    })

    it('a link out of the tree waits too; what happened is said on the other page', async () => {
      await mountAt('/tree/6/family')
      await start()
      router.push('/person/100')
      await flushPromises()
      expect(path()).toBe('/tree/6/family')
      answer(saved)
      await vi.waitFor(() => expect(path()).toBe('/person/100'))
      expect(useUiStore().toast).toEqual({ keypath: 'family.sent' })
      expect(treeStore.refreshChildren).toHaveBeenCalledTimes(1)
    })

    const closed = async () => {
      await vi.waitFor(() => expect(panel().exists()).toBe(false))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(path()).toBe('/tree/6')
      expect(wrapper.find('.tree-page__toast').text()).toBe(SENT)
      expect(useUiStore().toast).toBe('')
    }

    it('«Back», then «Forward»: the author has stayed, a save closes the panel as usual', async () => {
      await mountAt('/tree/4')
      await go('/tree/6')
      await go('/tree/6/family')
      await start()
      router.back()
      await flushPromises()
      router.forward()
      await flushPromises()
      expect(path()).toBe('/tree/6/family')
      answer(saved)
      await closed()
    })

    it('«Back», «Forward» and an error: the edits are guarded as before', async () => {
      await mountAt('/tree/6')
      await go('/tree/6/family')
      await start()
      router.back()
      await flushPromises()
      router.forward()
      await flushPromises()
      refuse({ response: { status: 500 } })
      await flushPromises()
      expect(path()).toBe('/tree/6/family')
      router.back()
      await vi.waitFor(() => expect(question().exists()).toBe(true))
      expect(panel().exists()).toBe(true)
    })

    it.each(['/tree/6/family?add=1', '/tree/6/family'])('a link out, then %s of the same draft: the link is forgotten', async (same) => {
      await mountAt('/tree/6')
      await go('/tree/6/family')
      await start()
      router.push('/person/100')
      await flushPromises()
      await go(same)
      answer(saved)
      await closed()
    })

    it('a held way out that fails in the end still leaves no panel open', async () => {
      await mountAt('/tree/6')
      await go('/tree/6/family')
      const stop = router.beforeEach((to) => to.name !== 'person-profile')
      await start()
      router.push('/person/100')
      await flushPromises()
      answer(saved)
      await vi.waitFor(() => expect(panel().exists()).toBe(false))
      stop()
    })

    it.each([
      ['a link', () => router.push('/broken').catch(() => {})],
      ['«Back»', () => router.back()],
    ])('%s to a page that cannot be loaded: no panel of the saved draft, the next one is new', async (_, leave) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await mountAt('/tree/6')
      router.options.history.push('/broken')
      await go('/tree/6/family')
      await start()
      leave()
      await flushPromises()
      expect(panel().exists()).toBe(true)
      answer(saved)
      await vi.waitFor(() => expect(panel().exists()).toBe(false))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(panel().exists()).toBe(false)
      expect(path()).toBe('/tree/6/family') // the router has not moved
      expect(treeStore.refreshChildren).toHaveBeenCalledTimes(1)

      await go('/tree/6/family')
      expect(wrapper.find('.row__name input').element.value).toBe('Абай')
      await type()
      router.push('/person/100')
      await vi.waitFor(() => expect(question().exists()).toBe(true))
    })

    it('an error keeps the author at the edits', async () => {
      await mountAt('/tree/6')
      await go('/tree/6/family')
      await start()
      router.push('/person/100')
      await flushPromises()
      refuse({ response: { status: 500 } })
      await flushPromises()
      expect(path()).toBe('/tree/6/family')
      expect(question().exists()).toBe(false)
      expect(wrapper.find('.family__foot [role="alert"]').text()).toBe(messages.en.family.error.failed)
    })

    it('the family was read anew after no answer: the tree under the panel as well', async () => {
      await mountAt('/tree/6/family')
      panel().vm.$emit('changed', { parentIds: [6] })
      await flushPromises()
      expect(treeStore.refreshChildren.mock.calls).toEqual([[[6]]])
      expect(panel().exists()).toBe(true)
    })
  })

  it('a session that ended does not throw the edits away', async () => {
    await mountAt('/tree/6/family')
    await type()
    useAuthStore().logout()
    await go('/login')
    expect(path()).toBe('/tree/6/family')
    expect(wrapper.find('.row__name input').element.value).toBe('Басқа')
  })
})
