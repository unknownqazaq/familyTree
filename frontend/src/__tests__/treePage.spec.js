/**
 * TreePage wiring with stubbed store loaders: selection races (focusSeq),
 * not-found, delete. Layout and canvas internals are covered elsewhere.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { useTreeStore } from '../stores/tree'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'
import TreePage from '../views/TreePage.vue'
import TreeCanvas from '../components/tree/TreeCanvas.vue'
import { persons as fixture, loadedParentIds as fixtureLoaded, GRANDCHILD_IDS } from './fixtures/shejireTree.js'

const Blank = { template: '<div />' }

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
  async function openDeleteDialog() {
    useAuthStore().user = { id: 1, role: 'user' } // creator of every fixture person
    await mountAt('/tree/6')
    await resolveFocus(6)
    await wrapper.find('.selected-card button[aria-label="More"]').trigger('click')
    await wrapper.find('.selected-card__menu-item--danger').trigger('click')
    await flushPromises()
    const dialog = wrapper.find('[role="dialog"]')
    expect(dialog.exists()).toBe(true)
    expect(dialog.text()).toContain('"Сақаба" will be deleted; their children become roots.')
    return dialog
  }
  const confirm = () => wrapper.findAll('.confirm-actions button')[1]

  it('deletes, drops the person and loaded descendants, and moves to the parent', async () => {
    treeStore.deletePerson = vi.fn().mockResolvedValue()
    await openDeleteDialog()
    await confirm().trigger('click')
    await flushPromises()

    expect(treeStore.deletePerson).toHaveBeenCalledWith(6)
    const ids = new Set(treeStore.persons.map((p) => p.id))
    expect(ids.has(6)).toBe(false)
    expect(GRANDCHILD_IDS.some((id) => ids.has(id))).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/tree/4')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(treeStore.loadFocus).toHaveBeenLastCalledWith(4)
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

  it('another failure shows «Could not delete»', async () => {
    treeStore.deletePerson = vi.fn().mockRejectedValue(new Error('network'))
    await openDeleteDialog()
    await confirm().trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="dialog"] [role="alert"]').text()).toBe('Could not delete')
  })
})
