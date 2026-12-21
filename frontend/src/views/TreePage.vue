<template>
  <div class="tree-page" :class="{ 'tree-page--crumbs': hasCrumbs }" :style="{ '--sheet-h': `${sheetH}px` }">
    <div v-if="showLoading" class="tree-page__status" role="status">
      <span class="tree-page__spinner" aria-hidden="true"></span>
      {{ t('tree.loading') }}
    </div>

    <div v-else-if="showRootsError" class="tree-page__status">
      <p role="alert">{{ t('tree.loadFailed') }}</p>
      <button type="button" class="btn btn-primary" @click="retry">{{ t('tree.retry') }}</button>
    </div>

    <div v-else-if="showEmpty" class="tree-page__status">
      <p>{{ t('tree.empty') }}</p>
      <router-link v-if="authStore.isAuthenticated" to="/person/new" class="btn btn-primary">
        {{ t('tree.addFirst') }}
      </router-link>
    </div>

    <template v-else>
      <TreeCanvas
        ref="canvasRef"
        :layout="layout"
        :selected-id="focusId"
        :insets="insets"
        @select="onSelect"
        @expand-collapsed="showAllAncestors = true"
      />
      <TreeLegend />
    </template>

    <SelectedCard
      v-if="cardVisible"
      ref="cardRef"
      :person="person"
      :generation="generation"
      :child-count="selectedChildCount"
      :descendant-count="selectedDescendantCount"
      :alt-name="person?.alt_name ?? null"
      :can-edit="canEdit"
      :can-delete="canDelete"
      :can-add="canAdd"
      :error="notFound ? t('tree.notFound') : null"
      :loading="focusLoading"
      :load-error="loadErrorText"
      @delete="askDelete"
      @retry="retry"
      @share="onShare"
    />

    <TreeFab
      v-if="!showLoading"
      :class="{ 'tree-page__fab--above-sheet': cardVisible }"
      :has-selection="!!person"
      :can-collapse="hasSideBranches"
      @search="ui.openSearch()"
      @collapse="collapseAll"
      @share="onShare"
      @center="fitCanvas"
    />

    <div class="tree-page__toast-region" role="status" aria-live="polite">
      <p v-if="toast" class="tree-page__toast">
        <RequestsHint v-if="toast.keypath" :keypath="toast.keypath" />
        <template v-else>{{ toast }}</template>
      </p>
    </div>

    <FamilyPanel
      v-if="familyId != null && draftOf(route) !== closedDraft"
      :key="draftOf(route)"
      ref="familyPanel"
      :person-id="familyId"
      @close="closeFamily()"
      @saved="onFamilySaved"
      @changed="refreshFamilies($event.parentIds)"
    />

    <ConfirmDialog
      :open="confirmOpen"
      :title="t('tree.deleteConfirmTitle')"
      :message="t(deleteReviewed ? 'tree.deleteReviewText' : 'tree.deleteConfirmText', { name: deleteTarget?.name ?? '' })"
      :confirm-label="deleteReviewed ? t('tree.deleteRequest') : t('tree.actions.delete')"
      danger
      :busy="deleting"
      :confirmable="!deleteLocked"
      @confirm="confirmDelete"
      @cancel="confirmOpen = false"
    >
      <p v-if="deleteLocked" class="error-msg" role="alert">
        <RequestLock :person="deleteTarget" :parent="lockParent" :husband="lockHusband" @go="confirmOpen = false" />
      </p>
      <p v-else-if="deleteError" class="error-msg" role="alert">{{ deleteError }}</p>
    </ConfirmDialog>
  </div>
</template>

<script setup>
/**
 * Full-screen tree: the route id is the selected person, `openIds` the open
 * branches; the visible tree is a pure function of both (utils/treeAccordion.js).
 * On /tree/:id/family the family panel is open over it.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NavigationFailureType, isNavigationFailure, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useTreeStore } from '../stores/tree'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'
import { buildChildrenByParentId, buildPersonById, buildRootIds } from '../utils/treeUtils'
import { buildPathIds, computeVisibleNodes, effectiveSelectedId, sideBranchDepth } from '../utils/treeAccordion'
import { isWife } from '../utils/lineage'
import { LAYOUT, chooseCollapseDepth, layoutAccordion } from '../utils/treeLayout'
import { canAddChild, canDeletePerson, canEditPerson, deleteNeedsReview } from '../utils/permissions'
import { afterDeleteRoute, parseId, SHEET_H } from '../utils/treeNav'
import { shareLink } from '../utils/share'
import { createPillMeasure } from '../utils/pillMeasure'
import TreeCanvas from '../components/tree/TreeCanvas.vue'
import SelectedCard from '../components/tree/SelectedCard.vue'
import TreeFab from '../components/tree/TreeFab.vue'
import TreeLegend from '../components/tree/TreeLegend.vue'
import FamilyPanel from '../components/family/FamilyPanel.vue'
import RequestsHint from '../components/requests/RequestsHint.vue'
import RequestLock from '../components/requests/RequestLock.vue'
import ConfirmDialog from '../components/ui/ConfirmDialog.vue'

const PHONE_QUERY = '(max-width: 640px)'
const MIN_SCALE = 0.75
/** Below this viewport width the tree uses LAYOUT.phoneMinPillW for its columns. */
const NARROW_VIEWPORT = 600
const TOAST_MS = 2000
/** Two sentences to read. */
const LONG_TOAST_MS = 7000
const TREE_ROUTES = new Set(['tree', 'tree-person', 'tree-family'])

const treeStore = useTreeStore()
const authStore = useAuthStore()
const ui = useUiStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()

// ─── Selection ───────────────────────────────────────────────────────────────
const ready = ref(false)
const person = ref(null)
const notFound = ref(false)
const focusLoading = ref(false)
/** Open branches, for as long as the page lives; ids inside a closed branch are kept. */
const openIds = ref(new Set())
/** Set by a click on the collapsed ancestors pill; reset by the next selection. */
const showAllAncestors = ref(false)
/** Some children requests failed (selection path, or the roots without a selection). */
const childrenFailed = ref(false)
/** /tree/roots failed. */
const rootsFailed = ref(false)
/** The person last selected by a click in the tree; null after any other navigation. */
let clickedId = null
let focusSeq = 0
/** Bumped by every store reset; a mount/reload begun before the latest one stops. */
let resetSeq = 0
let alive = true

function openBranches(ids) {
  openIds.value = new Set([...openIds.value, ...ids])
}
function closeBranch(id) {
  openIds.value = new Set([...openIds.value].filter((x) => x !== id))
}
/** The line to a person; for a wife, to her husband. */
const lineTo = (id) => buildPathIds(effectiveSelectedId(id, personById.value), personById.value)

/**
 * Load and apply a selection: its line and its children open, the other open
 * branches stay. Only the latest call wins: a slower earlier
 * load that resolves afterwards is dropped (focusSeq).
 */
async function select(id) {
  const seq = ++focusSeq
  // A dialog for the previous person must not act on the next one.
  confirmOpen.value = false
  childrenFailed.value = false
  if (id == null) {
    canvasRef.value?.release()
    person.value = null
    notFound.value = false
    focusLoading.value = false
    showAllAncestors.value = false
    showRoots(seq)
    return
  }
  focusLoading.value = true
  notFound.value = false
  let loaded = null
  if (!Number.isNaN(id)) {
    try {
      loaded = await treeStore.loadFocus(id)
    } catch {
      loaded = null
    }
  }
  if (seq !== focusSeq) return
  if (id !== clickedId) canvasRef.value?.release() // fit the view to it
  person.value = loaded
  notFound.value = !loaded
  focusLoading.value = false
  showAllAncestors.value = false
  nextTick(() => focusCardIfLost(true))
  if (!loaded) {
    showRoots(seq)
    return
  }
  openBranches(lineTo(loaded.id))
  // loadFocus swallows failed children requests; a path node (or a wife of
  // one, whose sons are shown in his column) left unloaded means one failed.
  // Not awaited: the card shows «N потомков» when it arrives (the store keeps it per record).
  treeStore.loadDescendantCount(loaded.id)
  childrenFailed.value = expectedLoadedIds(loaded.id).some((pid) => !treeStore.loadedParentIds.has(pid))
}

/** Path nodes to the selection, and every wife of theirs that has children. */
function expectedLoadedIds(id) {
  const pathIds = lineTo(id)
  const wifeIds = pathIds.flatMap((pid) =>
    (childrenByParentId.value.get(pid) ?? []).filter((c) => {
      const p = personById.value.get(c)
      return isWife(p) && p.has_children
    }),
  )
  return [...pathIds, ...wifeIds]
}

/** Without a selection the roots are open. */
async function showRoots(seq) {
  openBranches(rootIds.value)
  const results = await Promise.allSettled(rootIds.value.map((id) => treeStore.fetchNodeChildren(id)))
  if (seq !== focusSeq || !alive) return
  childrenFailed.value = results.some((r) => r.status === 'rejected')
}

async function loadRoots() {
  await treeStore.fetchRoots()
  if (!alive) return false
  rootsFailed.value = Boolean(treeStore.error)
  return true
}

/**
 * Open nodes to bring back: loading the roots drops everything else. What
 * could not be loaded stays here for the next «Retry».
 */
let lostBranches = []

/** Load the children of `nodes`, parents first; returns the nodes that failed. */
async function reloadChildren(nodes) {
  const failed = new Map()
  const depths = [...new Set(nodes.map((n) => n.depth))].sort((a, b) => a - b)
  for (const depth of depths) {
    await Promise.allSettled(
      nodes
        .filter((n) => n.depth === depth)
        .map(async (n) => {
          if (failed.has(n.parentId)) failed.set(n.id, n)
          else if (personById.value.has(n.id)) {
            await treeStore.fetchNodeChildren(n.id).catch(() => failed.set(n.id, n))
          }
        }),
    )
  }
  return [...failed.values()]
}

/** «Retry»: reload what failed. Calls the loaders directly (same route = router no-op). */
async function retry() {
  const mine = resetSeq
  const stopped = () => !alive || mine !== resetSeq
  if (rootsFailed.value) {
    const open = model0.value.nodes.filter((n) => n.open)
    if (!(await loadRoots()) || stopped()) return
    lostBranches = open
  }
  if (lostBranches.length) {
    const failed = await reloadChildren(lostBranches)
    if (stopped()) return
    lostBranches = failed
  }
  if (staleParents.length) {
    await refreshFamilies(staleParents)
    if (stopped()) return
  }
  if (TREE_ROUTES.has(route.name)) await select(parseId(route.params.id))
  if ((lostBranches.length || staleParents.length) && !stopped()) childrenFailed.value = true
}

/**
 * The tree store was reset (the signed-in user changed): everything shown
 * was loaded for the previous user. Drop the selection and load the roots
 * and the route's person again, as on mount.
 */
async function reloadAfterReset() {
  const mine = ++resetSeq
  focusSeq++ // a selection still loading for the previous user is dropped
  confirmOpen.value = false
  ready.value = false
  person.value = null
  notFound.value = false
  focusLoading.value = false
  childrenFailed.value = false
  rootsFailed.value = false
  showAllAncestors.value = false
  openIds.value = new Set()
  lostBranches = []
  staleParents = []
  if (!(await loadRoots()) || mine !== resetSeq) return
  ready.value = true
  if (TREE_ROUTES.has(route.name)) await select(parseId(route.params.id))
}

/**
 * One click both selects and opens or closes: a closed node opens, an open one
 * is first selected and closes with the next click.
 */
function onSelect(id) {
  const node = model0.value.nodes.find((n) => n.id === id)
  clickedId = id
  // While another person is loading, the route is already theirs: a click on
  // the one still shown as selected is a new selection, not a toggle.
  const isCurrent = parseId(route.params.id) === id
  if (isCurrent && id === selectedId.value) {
    if (node?.open) closeBranch(id)
    // select() also loads the children if an earlier request failed
    else if (node?.hasChildren) select(id)
    return
  }
  // Open at once: if the user clicks on before this one has loaded, it still opens.
  if (node?.hasChildren) openBranches([id])
  if (!isCurrent) router.replace({ name: 'tree-person', params: { id } })
  else if (!focusLoading.value) select(id)
}

/** «Collapse all»: only the line to the selection (without one, the roots) stays open. */
function collapseAll() {
  const keep = new Set(selectedId.value == null ? rootIds.value : lineTo(selectedId.value))
  canvasRef.value?.release()
  openIds.value = new Set([...openIds.value].filter((id) => keep.has(id)))
}

// ─── Visible tree ────────────────────────────────────────────────────────────
const personById = computed(() => buildPersonById(treeStore.persons))
const childrenByParentId = computed(() => buildChildrenByParentId(treeStore.persons))
const rootIds = computed(() => buildRootIds(treeStore.persons, personById.value))
// The person may have been removed from the store (deleted) before the route moves on.
const selectedId = computed(() => (person.value && personById.value.has(person.value.id) ? person.value.id : null))
/** The pill the tree centres on: a selected wife hands it to her husband. */
const focusId = computed(() => effectiveSelectedId(selectedId.value, personById.value))

const visibleArgs = computed(() => ({
  personById: personById.value,
  childrenByParentId: childrenByParentId.value,
  rootIds: rootIds.value,
  loadedParentIds: treeStore.loadedParentIds,
  selectedId: selectedId.value,
  openIds: openIds.value,
}))

// Pill widths from real text measurement (offscreen canvas); remeasured once
// the fonts have loaded. Without a canvas the layout's estimate is used.
const pillMeasure = createPillMeasure()
const fontsVersion = ref(0)
pillMeasure?.ready.then(() => {
  fontsVersion.value++
})
const layoutOptions = computed(() => {
  void fontsVersion.value // dependency: remeasure after the fonts load
  return {
    measureText: pillMeasure?.measureText,
    badgeText: (badge) => t(`tree.badge.${badge}`),
    motherText: (name) => t('tree.motherOf', { name }),
    noSonsText: () => t('tree.noSonsYet'),
    minPillW: viewportWidth.value < NARROW_VIEWPORT ? LAYOUT.phoneMinPillW : LAYOUT.minPillW,
  }
})

// chooseCollapseDepth must see the UNcollapsed columns.
const model0 = computed(() => computeVisibleNodes({ ...visibleArgs.value, collapseBeforeDepth: 0 }))
const layout0 = computed(() => layoutAccordion(model0.value.nodes, layoutOptions.value))

// ─── Card, permissions, layout insets ────────────────────────────────────────
const canEdit = computed(() => canEditPerson(person.value, authStore.user))
const canDelete = computed(() => canDeletePerson(person.value, authStore.user))
const canAdd = computed(() => canAddChild(authStore.isAuthenticated))

const showLoading = computed(() => treeStore.persons.length === 0 && (!ready.value || treeStore.loading))
const showRootsError = computed(() => treeStore.persons.length === 0 && !showLoading.value && rootsFailed.value)
const showEmpty = computed(() => treeStore.persons.length === 0 && !showLoading.value && !rootsFailed.value)
const loadErrorText = computed(() => {
  if (rootsFailed.value) return t('tree.loadFailed')
  if (childrenFailed.value) return t('tree.childrenLoadFailed')
  return null
})
const cardVisible = computed(
  () =>
    !showLoading.value &&
    !showRootsError.value &&
    (Boolean(person.value) || notFound.value || focusLoading.value || Boolean(loadErrorText.value)),
)

const viewportWidth = ref(typeof window === 'undefined' ? 1024 : window.innerWidth)
const phoneQuery = typeof window === 'undefined' ? null : (window.matchMedia?.(PHONE_QUERY) ?? null)
const isPhone = ref(Boolean(phoneQuery?.matches))

// Phone sheet: as high as its content (one name line: SHEET_H), measured.
const sheetH = ref(SHEET_H)
let sheetObserver = null
function observeSheet(el) {
  sheetObserver?.disconnect()
  sheetObserver = null
  if (!el || typeof ResizeObserver === 'undefined') return
  sheetObserver = new ResizeObserver(() => {
    const h = Math.round(el.offsetHeight)
    if (isPhone.value && h > 0 && h !== sheetH.value) sheetH.value = h
  })
  sheetObserver.observe(el)
}

// Desktop right: the card (210) + its margin (24) + air, so the rightmost
// column is not under it.
const CARD_INSET_RIGHT = 210 + 24 + 16
// Top: the «N колено» label strip (LAYOUT.labelStripH) plus a little air, so
// a fitted tree starts below the labels. The phone keeps its narrow width for
// the tree: the FAB floats over its bottom-right corner. Desktop bottom: clears
// the legend (bottom-left) and the FAB (bottom-right).
const LABEL_STRIP_INSET = LAYOUT.labelStripH + 8
const insets = computed(() => {
  if (isPhone.value) {
    return { top: LABEL_STRIP_INSET, right: 16, bottom: cardVisible.value ? sheetH.value + 16 : 16, left: 16 }
  }
  return { top: LABEL_STRIP_INSET, right: cardVisible.value ? CARD_INSET_RIGHT : 24, bottom: 80, left: 24 }
})

const hasSideBranches = computed(() =>
  selectedId.value == null
    ? model0.value.nodes.some((n) => n.open && n.depth > 0)
    : sideBranchDepth(model0.value.nodes) < Infinity,
)

const collapseBeforeDepth = computed(() => {
  // The phone shows the whole line: the screen goes to the selection and its
  // children (fitToBox's core), the ancestors are a swipe away.
  if (showAllAncestors.value || isPhone.value) return 0
  const { left, right } = insets.value
  // generations on the path (wives are not generations): the focus depth + 1
  const focusDepth = model0.value.nodes.find((n) => n.id === focusId.value && n.kind !== 'mother')?.depth ?? -1
  // the line and the children of the selection; side branches may go deeper
  const columns = layout0.value.columns.filter((c) => c.depth <= focusDepth + 1)
  const depth = chooseCollapseDepth(columns, focusDepth + 1, viewportWidth.value - left - right, MIN_SCALE, {
    minPillW: layoutOptions.value.minPillW,
  })
  // Folding must not hide an open side branch.
  return depth > sideBranchDepth(model0.value.nodes) ? 0 : depth
})

const model = computed(() =>
  collapseBeforeDepth.value === 0
    ? model0.value
    : computeVisibleNodes({ ...visibleArgs.value, collapseBeforeDepth: collapseBeforeDepth.value }),
)
const layout = computed(() =>
  collapseBeforeDepth.value === 0 ? layout0.value : layoutAccordion(model.value.nodes, layoutOptions.value),
)

// A selected wife is her `mother` node: no generation of her own.
const selectedNode = computed(() => model0.value.nodes.find((n) => n.id === selectedId.value) ?? null)
const generation = computed(() =>
  selectedNode.value && selectedNode.value.kind !== 'mother' ? selectedNode.value.depth + 1 : 0,
)
const selectedChildCount = computed(() => selectedNode.value?.childCount ?? null)
const selectedDescendantCount = computed(() => {
  const n = selectedId.value == null ? null : personById.value.get(selectedId.value)?.descendants_count
  return typeof n === 'number' ? n : null
})

const canvasRef = ref(null)
function fitCanvas() {
  canvasRef.value?.fit()
}

// TreeCanvas follows layout changes only; viewport and inset changes are ours.
watch(insets, async () => {
  await nextTick()
  canvasRef.value?.refit()
})

let resizeFrame = 0
function onResize() {
  cancelAnimationFrame(resizeFrame)
  resizeFrame = requestAnimationFrame(() => {
    viewportWidth.value = window.innerWidth
    fitCanvas()
  })
}

function onPhoneQueryChange(e) {
  isPhone.value = e.matches
}

// ─── Breadcrumb ──────────────────────────────────────────────────────────────
const hasCrumbs = computed(() => ui.breadcrumb.length > 0)
watch(generation, (g) => { ui.generation = g }, { immediate: true })
watch(
  () => model0.value.pathIds,
  // People only: a wife is not a generation, and a crumb always selects a person.
  (ids) =>
    ui.setBreadcrumb(
      ids
        .filter((id) => !isWife(personById.value.get(id)))
        .map((id) => ({ id, name: personById.value.get(id)?.name ?? '' })),
    ),
  { immediate: true },
)

// ─── Delete ──────────────────────────────────────────────────────────────────
const confirmOpen = ref(false)
const deleting = ref(false)
const deleteError = ref('')
/** Refused: the person has joined an open request. */
const deleteLocked = ref(false)
const lockParent = computed(() => personById.value.get(deleteTarget.value?.parent_id) ?? null)
const lockHusband = computed(() => (isWife(lockParent.value) ? personById.value.get(lockParent.value.parent_id) ?? null : null))
const deleteTarget = ref(null)
const deleteReviewed = computed(() => deleteNeedsReview(deleteTarget.value, authStore.user))

function askDelete() {
  if (!person.value) return
  deleteTarget.value = person.value
  deleteError.value = ''
  deleteLocked.value = false
  confirmOpen.value = true
}

async function confirmDelete() {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  deleting.value = true
  deleteError.value = ''
  deleteLocked.value = false
  let requested
  try {
    requested = await treeStore.deletePerson(target.id)
  } catch (e) {
    const status = e?.response?.status
    if (status === 409 && e?.response?.data?.error === 'person in request') {
      // Whose request it is: only the record read anew says so.
      const { person: fresh } = await treeStore.fetchPersonResult(target.id)
      if (!alive) return
      deleteTarget.value = { ...target, ...fresh, in_request: true }
      deleteLocked.value = true
      deleting.value = false
      return
    }
    deleteError.value = status === 403 ? t('treeMap.forbidden')
      : status === 409 && e?.response?.data?.error === 'person has wives' ? t('errors.hasWives')
      : t('tree.deleteFailed')
    deleting.value = false
    return
  }
  if (requested) {
    if (!alive) return
    deleting.value = false
    confirmOpen.value = false
    showToast(t('tree.deleteRequested'), LONG_TOAST_MS)
    return
  }
  treeStore.removePersonFromStore(target.id)
  closeBranch(target.id)
  // The page may have unmounted, or the user moved on, while the request ran.
  if (!alive) return
  deleting.value = false
  confirmOpen.value = false
  if (person.value?.id === target.id) person.value = null
  if (parseId(route.params.id) === target.id) router.replace(afterDeleteRoute(target))
}

// ─── Share toast ─────────────────────────────────────────────────────────────
/** A text, or { keypath } as in stores/ui.js. */
const toast = ref('')
let toastTimer = null

function showToast(content, ms = TOAST_MS) {
  clearTimeout(toastTimer)
  toast.value = content
  toastTimer = setTimeout(() => {
    toast.value = ''
  }, ms)
}

async function onShare() {
  const p = person.value
  if (!p) return
  // Phones get the system share sheet; desktops copy. 'shared'/'cancelled' need no toast.
  const result = await shareLink(`${window.location.origin}/tree/${p.id}`, p.name, undefined, {
    preferShare: isPhone.value,
  })
  if (result === 'copied') showToast(t('tree.shareCopied'))
  else if (result === 'failed') showToast(t('tree.shareFailed'))
}

// ─── Family panel ────────────────────────────────────────────────────────────
const familyPanel = ref(null)
const familyId = computed(() => (route.name === 'tree-family' ? parseId(route.params.id) : null))
/** Each family and each `?from` have a draft, and a panel, of their own. */
const draftOf = (to) => `${parseId(to.params.id)}-${to.query.from ?? ''}`
/**
 * Saved or given up: its panel is not shown any more, whatever becomes of the
 * navigation that follows (the page it leads to may fail to load). The next
 * navigation that ends at the panel opens a new one.
 */
const closedDraft = ref(null)
/** The page before this one, where the history does not say it (it does in browsers). */
let openedFrom = null
/** Pages that closing the panel does not lead back to. */
const NOT_BACK = new Set(['tree-family', 'login', 'register'])

/** Back to where the panel was opened; `toTree`: only if that is the tree. */
function closeFamily(toTree = false) {
  closedDraft.value = draftOf(route)
  const back = router.options.history.state?.back ?? openedFrom
  const name = back == null ? null : router.resolve(back).name
  if (name != null && !NOT_BACK.has(name) && (!toTree || TREE_ROUTES.has(name))) router.back()
  else router.replace({ name: 'tree-person', params: { id: route.params.id } })
}

/**
 * The panel is gone and the button that opened it may be too (another person
 * was selected meanwhile): the card takes the focus, once its person is there.
 */
const cardRef = ref(null)
watch(() => cardRef.value?.$el, observeSheet)
let refocusCard = false
const panelShown = computed(() => familyId.value != null && draftOf(route) !== closedDraft.value)
watch(panelShown, (shown, was) => {
  if (!was || shown) return
  refocusCard = true
  nextTick(() => focusCardIfLost(false))
})
/** `settled`: a selection has just loaded, nothing else is coming. */
function focusCardIfLost(settled) {
  if (!refocusCard || !alive) return
  const el = document.activeElement
  const isLost = !el || el === document.body || !el.isConnected
  if (isLost && !focusLoading.value) cardRef.value?.focus()
  if (settled || !isLost) refocusCard = false
}

/** Their children could not be read after a save: the next «Retry» asks again. */
let staleParents = []

async function refreshFamilies(parentIds) {
  const mine = resetSeq
  canvasRef.value?.hold(focusId.value)
  staleParents = []
  try {
    await treeStore.refreshChildren(parentIds)
  } catch {
    if (!alive || mine !== resetSeq) return
    staleParents = parentIds
    childrenFailed.value = true
  }
}

async function onFamilySaved({ requestId, parentIds, waits = true }) {
  const content = requestId != null && waits ? { keypath: 'family.sent' } : t('family.saved')
  // Somebody on the way out goes on to where they were going.
  if (heldFor) closedDraft.value = draftOf(route)
  else closeFamily(true)
  if (heldFor && !TREE_ROUTES.has(heldFor.name)) ui.showToast(content, LONG_TOAST_MS)
  else showToast(content, LONG_TOAST_MS)
  await refreshFamilies(parentIds)
  const shown = person.value
  if (!alive || !shown) return
  const now = personById.value.get(shown.id)
  if (now) {
    person.value = now
    treeStore.loadDescendantCount(now.id)
    return
  }
  person.value = null
  if (parseId(route.params.id) === shown.id) router.replace(afterDeleteRoute(shown))
}

/** Where the author wants to go while the edits are being sent. */
let heldFor = null

/** The author has stayed after all. The router has dropped what was held: true, or it would step back for it. */
function dropHeld() {
  heldFor = null
  familyPanel.value?.dropHeld()
}

/** Any way out of the panel, the browser's «Back» too, asks about unsent edits. */
const stopBeforeEach = router.beforeEach((to, from) => {
  const panel = familyPanel.value
  if (!panel) return true
  if (to.name === 'tree-family' && draftOf(to) === draftOf(from)) {
    dropHeld()
    return true
  }
  // The session has ended under the author's hands: the panel says so and keeps the edits.
  if (to.name === 'login' && !authStore.isAuthenticated) return !panel.hasEdits()
  if (!panel.isSending()) return panel.confirmLeave()
  heldFor = to
  return panel.confirmLeave().finally(() => {
    if (heldFor === to) heldFor = null
  })
})
const stopFamilyOrigin = router.afterEach((to, from, failure) => {
  if (!failure && to.name === 'tree-family') openedFrom = from.name ? from.fullPath : null
  // The same address again asks no guard.
  const isSameAddress = isNavigationFailure(failure, NavigationFailureType.duplicated)
  if (isSameAddress) dropHeld()
  if (!failure || isSameAddress) closedDraft.value = null
})

// ─── Lifecycle ───────────────────────────────────────────────────────────────
// Ignore param changes while this page is leaving (e.g. to /person/:id).
watch(
  () => route.params.id,
  (raw) => {
    const id = parseId(raw)
    if (id !== clickedId) clickedId = null
    if (ready.value && TREE_ROUTES.has(route.name)) select(id)
  },
)

// Search or the breadcrumb leading to the person already selected: the route
// does not change, but their branch may be closed or off screen.
const stopAfterEach = router.afterEach(async (to, _from, failure) => {
  if (!isNavigationFailure(failure, NavigationFailureType.duplicated)) return
  if (!ready.value || !TREE_ROUTES.has(to.name)) return
  clickedId = null
  await select(parseId(to.params.id))
  await nextTick()
  if (alive) fitCanvas()
})

watch(() => treeStore.epoch, reloadAfterReset)

onMounted(async () => {
  phoneQuery?.addEventListener?.('change', onPhoneQueryChange)
  window.addEventListener('resize', onResize)

  const mine = resetSeq
  // A reset during this load starts its own (reloadAfterReset).
  if (!(await loadRoots()) || mine !== resetSeq) return
  ready.value = true
  if (TREE_ROUTES.has(route.name)) await select(parseId(route.params.id))
})

onBeforeUnmount(() => {
  alive = false
  focusSeq++
  stopAfterEach()
  stopBeforeEach()
  stopFamilyOrigin()
  phoneQuery?.removeEventListener?.('change', onPhoneQueryChange)
  sheetObserver?.disconnect()
  window.removeEventListener('resize', onResize)
  cancelAnimationFrame(resizeFrame)
  clearTimeout(toastTimer)
  ui.setBreadcrumb([])
  ui.generation = 0
})
</script>

<style scoped>
/* --sheet-h: the phone sheet's measured height (SHEET_H in utils/treeNav.js until measured), inline. */
.tree-page {
  position: relative;
  /* the header's 1px bottom border is outside --header-h */
  height: calc(100vh - var(--header-h) - 1px);
  height: calc(100dvh - var(--header-h) - 1px);
  overflow: hidden;
  background: var(--bg);
}

@media (max-width: 640px) {
  /* minus the 36px breadcrumb strip under the header */
  .tree-page--crumbs {
    height: calc(100vh - var(--header-h) - 1px - 36px);
    height: calc(100dvh - var(--header-h) - 1px - 36px);
  }
  .tree-page .tree-page__fab--above-sheet {
    bottom: calc(var(--sheet-h) + 16px);
  }
}

.tree-page__status {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 24px;
  text-align: center;
  color: var(--text-2);
  font-size: 15px;
}

.tree-page__spinner {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 3px solid var(--line);
  border-top-color: var(--accent);
  animation: tree-page-spin 0.9s linear infinite;
}
@keyframes tree-page-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .tree-page__spinner { animation-duration: 3s; }
}

.tree-page__toast-region {
  position: absolute;
  left: 50%;
  bottom: 24px;
  z-index: 40;
  width: max-content;
  max-width: calc(100% - 32px);
  transform: translateX(-50%);
  pointer-events: none;
}
.tree-page__toast {
  padding: 10px 16px;
  background: var(--text);
  color: var(--bg);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-2);
  font-size: 14px;
  font-weight: 500;
  text-align: center;
}
@media (max-width: 640px) {
  .tree-page__toast-region {
    bottom: calc(var(--sheet-h) + 16px); /* above the sheet */
  }
}
</style>
