<template>
  <div class="profile-page">
    <div v-if="pageState === 'loading'" class="profile profile--skeleton" aria-busy="true" :aria-label="t('profile.loading')">
      <div class="card profile__line profile__sk-card"></div>
      <div class="profile__main">
        <div class="card profile__head">
          <span class="profile__sk profile__sk--title"></span>
          <span class="profile__sk profile__sk--line"></span>
          <span class="profile__sk profile__sk--line profile__sk--short"></span>
        </div>
        <div class="card profile__sk-card"></div>
      </div>
    </div>

    <div v-else-if="pageState === 'notFound'" class="card profile__not-found">
      <p role="alert">{{ t('tree.notFound') }}</p>
      <router-link to="/tree" class="btn btn-primary">{{ t('profile.toTree') }}</router-link>
    </div>

    <div v-else-if="pageState === 'error'" class="card profile__not-found profile__load-error">
      <p role="alert">{{ t('profile.loadFailed') }}</p>
      <button type="button" class="btn btn-primary" @click="reload">{{ t('tree.retry') }}</button>
    </div>

    <template v-else>
      <!-- Board ProfileB: the line on the left, the cards on the right; below 900px
           one column: name card, line, children, siblings, info (ProfilePhone). -->
      <div class="profile">
        <LineageCard
          class="profile__line"
          :name="person.name"
          :items="lineItems"
          :status="lineStatus"
          :current-id="person.id"
          @expand="lineExpanded = true"
          @retry="loadLine(person.id)"
        />

        <div class="profile__main">
          <ModerationNote class="profile__note" :person="person" />
          <DeletionNote class="profile__note" :person="person" @cancelled="onDeletionCancelled" />
          <header class="card profile__head">
            <div class="profile__title-row">
              <h1 ref="nameEl" class="profile__name" tabindex="-1">{{ person.name }}</h1>
              <span v-if="isMother" class="badge profile__mother">{{ t('tree.branchMother') }}</span>
              <span v-else-if="generation && !isPhone" class="profile__gen">{{ t('tree.generation', { n: generation }) }}</span>
              <span v-if="badge" class="badge profile__badge" :class="`profile__badge--${badge}`">
                {{ t(`tree.badge.${badge}`) }}
              </span>
            </div>

            <div v-if="altName || kinText || clan || phoneMeta || person.designation" class="profile__lines">
              <!-- Phone (ProfilePhone): one grey line «13 колено · сын Сеңге · 14 детей», no path. -->
              <p v-if="isPhone && phoneMeta" class="profile__meta">{{ phoneMeta }}</p>
              <!-- «также: Шаңия · Орта жүз › Керей › Абақ» (P3Profile): with an alt name the path goes here. -->
              <i18n-t
                v-if="altName"
                :keypath="clan && !isPhone ? 'profile.alsoAndPath' : 'profile.alsoKnownAs'"
                tag="p"
                scope="global"
                class="profile__alt"
              >
                <template #alt><b class="profile__alt-name">{{ altName }}</b></template>
                <template #path><span class="profile__clan">{{ clan }}</span></template>
              </i18n-t>
              <!-- «Сын Сеңге · Орта жүз › Керей › Абақ» (ProfileB); the root has neither. -->
              <p v-if="!isPhone && (kinText || (clan && !altName))" class="profile__kin">
                <span v-if="kinText" class="profile__kin-of">{{ kinText }}</span>
                <template v-if="clan && !altName">
                  <span v-if="kinText" class="profile__sep"> · </span>
                  <span class="profile__clan">{{ clan }}</span>
                </template>
              </p>
              <p v-if="person.designation" class="profile__designation">{{ person.designation }}</p>
            </div>

            <div class="profile__actions">
              <router-link :to="`/tree/${person.id}`" class="btn btn-primary profile__act">
                {{ isPhone ? t('profile.openInTreeShort') : t('profile.openInTree') }}
              </router-link>
              <router-link :to="`/relation?a=${person.id}`" class="btn btn-ghost profile__act">
                {{ isPhone ? t('profile.relationShort') : t('profile.relation') }}
              </router-link>
              <button
                type="button"
                class="btn btn-ghost profile__act profile__share"
                :class="{ 'profile__share--icon': isPhone }"
                :aria-label="isPhone ? t('profile.share') : undefined"
                @click="onShare"
              >
                <svg
                  v-if="isPhone"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M7 17L17 7" /><path d="M8 7h9v9" />
                </svg>
                <template v-else>{{ t('profile.share') }}</template>
              </button>

              <div v-if="canEdit || canAdd" ref="moreRoot" class="profile__more" @keydown="onMenuKeydown">
                <button
                  ref="moreBtn"
                  type="button"
                  class="btn btn-ghost profile__act profile__more-btn"
                  aria-haspopup="menu"
                  :aria-label="t('tree.actions.more')"
                  :aria-expanded="menuOpen ? 'true' : 'false'"
                  :aria-controls="menuId"
                  @click="menuOpen ? closeMenu(false) : openMenu()"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
                  </svg>
                </button>
                <ul v-if="menuOpen" :id="menuId" ref="menuEl" class="profile__menu" role="menu">
                  <li v-if="canEdit" role="none">
                    <router-link :to="`/person/${person.id}/edit`" class="profile__menu-item" role="menuitem">
                      {{ t('profile.edit') }}
                    </router-link>
                  </li>
                  <!-- The panel opens over the tree; closing it comes back here. -->
                  <template v-if="canAdd">
                    <li role="none">
                      <router-link :to="`/tree/${person.id}/family`" class="profile__menu-item" role="menuitem">
                        {{ t('tree.editDescendants') }}
                      </router-link>
                    </li>
                    <li role="none">
                      <router-link :to="`/tree/${person.id}/family?add=1`" class="profile__menu-item" role="menuitem">
                        {{ t('profile.addChild') }}
                      </router-link>
                    </li>
                  </template>
                  <li v-if="orderGroups.length" role="none">
                    <button type="button" class="profile__menu-item" role="menuitem" @click="openOrder">
                      {{ t('profile.childOrder') }}
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </header>

          <section id="children" class="card profile__section profile__children">
            <h2 class="profile__section-title">{{ childrenTitle }}</h2>
            <div v-if="kids.state === 'loading'" class="profile__chips-sk" :aria-label="t('profile.loading')" aria-busy="true">
              <span v-for="n in 3" :key="n"></span>
            </div>
            <div v-else-if="kids.state === 'error'" class="profile__list-error" role="alert">
              <span>{{ t('profile.listFailed') }}</span>
              <button type="button" class="profile__retry" @click="loadChildren(person.id)">{{ t('tree.retry') }}</button>
            </div>
            <p v-else-if="kids.items.length === 0 && kids.groups.length === 0" class="profile__empty">
              {{ t('profile.noChildren') }}
            </p>
            <PersonChips v-else-if="kids.groups.length === 0" :people="kids.items" />
            <div v-else class="profile__groups">
              <div v-if="kids.items.length" class="profile__group">
                <PersonChips :people="kids.items" />
              </div>
              <div v-for="g in kids.groups" :key="g.mother.id" class="profile__group">
                <h3 class="profile__group-title">
                  <router-link :to="`/person/${g.mother.id}`">{{ t('profile.childrenOfMother', { name: g.mother.name }) }}</router-link>
                </h3>
                <PersonChips v-if="g.items.length" :people="g.items" />
                <p v-else class="profile__empty profile__empty--group">{{ t('tree.noSonsYet') }}</p>
              </div>
            </div>
          </section>

          <section v-if="showSiblings" class="card profile__section profile__siblings">
            <div class="profile__section-head">
              <h2 class="profile__section-title">{{ sibs.state === 'ready' ? t('profile.siblings', { n: sibs.items.length }) : t('profile.siblingsTitle') }}</h2>
              <!-- Phone (ProfilePhone): «Братья · 4   Показать ›», the chips on tap. -->
              <button
                v-if="sibsCollapsible"
                type="button"
                class="profile__sibs-toggle"
                :aria-expanded="sibsOpen ? 'true' : 'false'"
                :aria-controls="sibsOpen && sibs.state === 'ready' ? sibsListId : undefined"
                @click="sibsOpen = !sibsOpen"
              >
                {{ sibsOpen ? t('profile.hideList') : t('profile.showList') }}
                <span class="profile__sibs-chevron" aria-hidden="true">›</span>
              </button>
            </div>
            <div v-if="sibs.state === 'loading'" class="profile__chips-sk" :aria-label="t('profile.loading')" aria-busy="true">
              <span v-for="n in 3" :key="n"></span>
            </div>
            <div v-else-if="sibs.state === 'error'" class="profile__list-error" role="alert">
              <span>{{ t('profile.listFailed') }}</span>
              <button type="button" class="profile__retry" @click="loadSiblings(person)">{{ t('tree.retry') }}</button>
            </div>
            <PersonChips v-else-if="!sibsCollapsible || sibsOpen" :id="sibsListId" :people="sibs.items" />
          </section>

          <section class="card profile__section profile__info">
            <h2 class="profile__section-title">{{ t('profile.info') }}</h2>
            <template v-if="person.reference || person.history">
              <div v-if="person.reference" class="profile__field">
                <h3 class="profile__field-label">{{ t('person.referenceLabel') }}</h3>
                <p class="profile__text">{{ person.reference }}</p>
              </div>
              <div v-if="person.history" class="profile__field">
                <h3 class="profile__field-label">{{ t('person.historyLabel') }}</h3>
                <p class="profile__text">{{ person.history }}</p>
              </div>
            </template>
            <p v-else class="profile__empty">
              {{ t('profile.noInfo') }}
              <router-link v-if="canEdit" :to="`/person/${person.id}/edit`" class="profile__empty-link">
                {{ t('profile.edit') }}
              </router-link>
            </p>
          </section>
        </div>
      </div>

      <ChildOrderPanel v-if="orderOpen" :parent="person" :groups="orderGroups" @close="onOrderClose" />

      <div class="profile__toast-region" role="status" aria-live="polite">
        <p v-if="toast" class="profile__toast">{{ toast }}</p>
      </div>
    </template>
  </div>
</template>

<script setup>
/**
 * Person profile: header with actions, lineage column (root → person),
 * children, siblings, reference/history. A wife (branch mother) is no
 * generation: her profile shows a «мать ветки» badge and her sons; a husband's
 * children are his direct sons, then one group per wife with her sons. Loading order (spec): the record
 * first, then children, siblings and the line in parallel. Every load is
 * tagged with a request number so answers for a previous :id are dropped.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useTreeStore } from '../stores/tree'
import { useAuthStore } from '../stores/auth'
import { buildPersonById, compareSiblings } from '../utils/treeUtils'
import { buildLineage, collapseLineage, displayName, generationNumbers, isWife } from '../utils/lineage'
import { canAddChild, canEditPerson, visibilityBadge } from '../utils/permissions'
import { genderOf } from '../utils/kinship'
import ModerationNote from '../components/moderation/ModerationNote.vue'
import DeletionNote from '../components/moderation/DeletionNote.vue'
import { shareLink } from '../utils/share'
import { parseId } from '../utils/treeNav'
import LineageCard from '../components/profile/LineageCard.vue'
import PersonChips from '../components/profile/PersonChips.vue'
import ChildOrderPanel from '../components/profile/ChildOrderPanel.vue'

const PHONE_QUERY = '(max-width: 640px)'
const TOAST_MS = 2000
const ROUTE_NAME = 'person-profile'

const route = useRoute()
const treeStore = useTreeStore()
const authStore = useAuthStore()
const { t } = useI18n()

// ─── Page state ──────────────────────────────────────────────────────────────
/** 'loading' | 'ready' | 'notFound' | 'error' */
const pageState = ref('loading')
const person = ref(null)
/**
 * All lists are in birth order (compareSiblings, the tree's rule), not the
 * server's order.
 * all: every visible child (wives and direct sons mixed);
 * items: children that are not wives (a husband's direct sons, or everyone);
 * groups: one per wife among the children, with her sons.
 */
const kids = reactive({ state: 'loading', all: [], items: [], groups: [] })
/** state 'none': no parent. A hidden parent is told by the line (showSiblings). */
const sibs = reactive({ state: 'none', items: [] })
/** 'loading' | 'root' | 'hidden' | 'error' */
const lineStatus = ref('loading')
const lineExpanded = ref(false)

// One counter per loader; a new :id bumps them all so late answers are ignored.
const seq = { page: 0, children: 0, siblings: 0, line: 0 }
function bumpAll() {
  for (const k of Object.keys(seq)) seq[k]++
}

async function load(id) {
  bumpAll()
  const mine = seq.page
  closeMenu(false)
  orderOpen.value = false
  pageState.value = 'loading'
  person.value = null
  lineExpanded.value = false
  lineStatus.value = 'loading'
  kids.state = 'loading'
  kids.all = []
  kids.items = []
  kids.groups = []
  sibs.state = 'none'
  sibs.items = []
  sibsOpen.value = false
  if (id == null || Number.isNaN(id)) {
    pageState.value = 'notFound'
    return
  }
  const { status, person: data } = await treeStore.fetchPersonResult(id)
  if (mine !== seq.page) return
  if (status !== 'ok') {
    pageState.value = status
    return
  }
  person.value = data
  pageState.value = 'ready'
  loadChildren(id)
  loadSiblings(data)
  loadLine(id)
}

/** «Retry» after a failed record load: reload everything for the current :id. */
function reload() {
  load(parseId(route.params.id))
}

/**
 * The children list, then (same counter, so a new :id drops them) each wife's
 * sons in parallel. A wife known to have no children is not asked.
 */
async function loadChildren(id) {
  const mine = ++seq.children
  kids.state = 'loading'
  try {
    const data = await treeStore.getChildren(id)
    if (mine !== seq.children) return
    const list = (Array.isArray(data) ? data : []).slice().sort(compareSiblings)
    const wives = list.filter(isWife)
    const sons = await Promise.all(
      wives.map((w) => (w.has_children === false ? [] : treeStore.getChildren(w.id))),
    )
    if (mine !== seq.children) return
    kids.all = list
    kids.items = list.filter((c) => !isWife(c))
    kids.groups = wives.map((mother, i) => ({
      mother,
      items: (Array.isArray(sons[i]) ? sons[i] : []).filter((c) => !isWife(c)).sort(compareSiblings),
    }))
    kids.state = 'ready'
  } catch {
    if (mine !== seq.children) return
    kids.state = 'error'
  }
}

async function loadSiblings(p) {
  const mine = ++seq.siblings
  // A wife has no brothers here: her «siblings» would be her husband's sons.
  if (p.parent_id == null || isWife(p)) {
    sibs.state = 'none'
    return
  }
  sibs.state = 'loading'
  try {
    const data = await treeStore.getChildren(p.parent_id)
    if (mine !== seq.siblings) return
    // Children of the same parent except wives: for a son of a wife, sons of
    // the same mother (half-brothers are on the father's profile).
    sibs.items = (Array.isArray(data) ? data : []).filter((c) => c.id !== p.id && !isWife(c)).sort(compareSiblings)
    sibs.state = 'ready'
  } catch {
    if (mine !== seq.siblings) return
    // The children endpoint answers 200 even for a hidden parent, so any
    // failure is a real one. A hidden parent is told by the line (showSiblings).
    sibs.state = 'error'
  }
}

async function loadLine(id) {
  const mine = ++seq.line
  lineStatus.value = 'loading'
  let status
  try {
    status = await treeStore.loadAncestorChain(id)
  } catch {
    status = 'error'
  }
  if (mine !== seq.line) return
  lineStatus.value = status
}

// ─── Derived ─────────────────────────────────────────────────────────────────
/** Root first; read from the store, so a line reload never touches the header data. */
const line = computed(() => {
  if (!person.value || (lineStatus.value !== 'root' && lineStatus.value !== 'hidden')) return []
  return buildLineage(person.value.id, buildPersonById(treeStore.persons))
})
const lineItems = computed(() => collapseLineage(line.value, lineExpanded.value ? { max: Infinity } : undefined))
const isMother = computed(() => isWife(person.value))
/** Generations count non-wives only; a wife has none (null). */
const generation = computed(() =>
  lineStatus.value === 'root' && line.value.length ? generationNumbers(line.value).at(-1) : null,
)
/** «жүз › род › …»: up to three non-wife nodes after the root, not the person themself. */
const clan = computed(() => {
  if (lineStatus.value !== 'root') return ''
  const men = line.value.filter((p) => !isWife(p))
  // A wife is not in `men`, so for her the whole list is above her.
  const end = Math.min(4, isMother.value ? men.length : men.length - 1)
  return men
    .slice(1, end)
    .map((p) => p.name)
    .join(' › ')
})
/** The alternative name, trimmed; '' when there is none. */
const altName = computed(() => (typeof person.value?.alt_name === 'string' ? person.value.alt_name.trim() : ''))
/**
 * «Сын {отец}» (a daughter: «дочь»), or for a wife «жена {муж}» (board ProfileB), from the line the
 * page already loads. The father of a wife's son is her husband, the record
 * above her. None for the root, or while the record above is hidden.
 */
const kinPerson = computed(() => {
  const l = line.value
  if (l.length < 2) return null
  const parent = l.at(-2)
  if (isMother.value) return parent
  const father = isWife(parent) ? l.at(-3) : parent
  return father && !isWife(father) ? father : null
})
/** «Сын» / «Дочь» / «жена» line keys: a daughter is a non-wife with gender 'f'. */
const kinKeys = computed(() => {
  if (isMother.value) return { full: 'profile.wifeOf', inline: 'profile.wifeOfInline' }
  if (genderOf(person.value) === 'f') return { full: 'profile.daughterOf', inline: 'profile.daughterOfInline' }
  return { full: 'profile.sonOf', inline: 'profile.sonOfInline' }
})
const kinText = computed(() => {
  if (!kinPerson.value) return ''
  const name = displayName(kinPerson.value)
  return t(kinKeys.value.full, { name })
})
/** The parent is hidden when the line is cut right above the person. */
const parentHidden = computed(() => lineStatus.value === 'hidden' && line.value.length === 1)
/**
 * Only once the line has settled: until then a hidden parent can't be told
 * apart (its children request succeeds with the visible ones), and siblings
 * shown under it would vanish a moment later.
 */
const showSiblings = computed(
  () =>
    lineStatus.value !== 'loading' &&
    sibs.state !== 'none' &&
    !parentHidden.value &&
    !(sibs.state === 'ready' && sibs.items.length === 0),
)

const childCount = computed(() => kids.items.length + kids.groups.reduce((n, g) => n + g.items.length, 0))
/**
 * Phone name card (ProfilePhone): «13 колено · сын Сеңге · 14 детей» — the
 * generation, the father (or husband) and, once the list is loaded, the count
 * of what the children section shows. Parts that are unknown are left out.
 */
const NAME_MARK = '\u0001'
const phoneMeta = computed(() => {
  const parts = []
  let leadsWithName = false
  if (generation.value) parts.push(t('tree.generation', { n: generation.value }))
  if (kinPerson.value) {
    const name = displayName(kinPerson.value)
    const key = kinKeys.value.inline
    parts.push(t(key, { name }))
    // kk puts the name first («{name} әйелі»): never capitalise a name
    if (parts.length === 1) leadsWithName = t(key, { name: NAME_MARK }).startsWith(NAME_MARK)
  }
  if (kids.state === 'ready' && childCount.value > 0) {
    parts.push(t(isMother.value ? 'plural.sons' : 'plural.children', childCount.value))
  }
  const line = parts.join(' · ')
  return leadsWithName ? line : line.charAt(0).toUpperCase() + line.slice(1)
})
const childrenTitle = computed(() => {
  const ready = kids.state === 'ready'
  if (isMother.value) return ready ? t('profile.sons', { n: childCount.value }) : t('profile.sonsTitle')
  return ready ? t('profile.children', { n: childCount.value }) : t('profile.childrenTitle')
})

const badge = computed(() => visibilityBadge(person.value))

/** Phone: siblings collapse to a «Показать ›» row (ProfilePhone); reset per :id. */
const sibsOpen = ref(false)
const sibsListId = `profile-sibs-${useId()}`
const sibsCollapsible = computed(() => isPhone.value && sibs.state === 'ready')
const canEdit = computed(() => canEditPerson(person.value, authStore.user))

const nameEl = ref(null)
/** The pressed button goes away with the notice: the focus moves to the name. */
function onDeletionCancelled() {
  person.value.deletion_requested = false
  nameEl.value?.focus()
}
const canAdd = computed(() => canAddChild(authStore.isAuthenticated))

// ─── «Порядок детей» ─────────────────────────────────────────────────────────
/**
 * The lists the order panel offers, each with ≥ 2 children (a single child
 * has no order): the person's own children as one list (for a husband: his
 * wives and direct sons together, so the request keeps the sons' order), then
 * each wife's sons — for a wife the viewer may edit. Only what the profile
 * loaded, i.e. what the viewer can see; the server leaves hidden ones alone.
 */
const orderGroups = computed(() => {
  if (!canEdit.value || kids.state !== 'ready') return []
  const user = authStore.user
  const wives = kids.groups.filter((g) => canEditPerson(g.mother, user))
  const lists = [
    { title: kids.groups.length ? t('profile.childrenTitle') : null, parentId: person.value.id, children: kids.all },
    ...wives.map((g) => ({
      title: t('profile.childrenOfMother', { name: g.mother.name }),
      parentId: g.mother.id,
      children: g.items,
    })),
  ]
  return lists.filter((g) => g.children.length >= 2)
})
const orderOpen = ref(false)

function openOrder() {
  closeMenu(false)
  orderOpen.value = true
}

/** Back to «⋯»; after a save the children are reloaded in their new order. */
async function onOrderClose({ saved } = {}) {
  orderOpen.value = false
  if (saved && person.value) loadChildren(person.value.id)
  await nextTick()
  moreBtn.value?.focus()
}

// ─── «⋯» menu ────────────────────────────────────────────────────────────────
const menuId = `profile-menu-${useId()}`
const menuOpen = ref(false)
const moreRoot = ref(null)
const moreBtn = ref(null)
const menuEl = ref(null)

const menuItems = () => Array.from(menuEl.value?.querySelectorAll('[role="menuitem"]') ?? [])

function onDocumentPointerDown(e) {
  if (!moreRoot.value?.contains(e.target)) closeMenu(false)
}

async function openMenu() {
  menuOpen.value = true
  document.addEventListener('pointerdown', onDocumentPointerDown)
  await nextTick()
  menuItems()[0]?.focus()
}

function closeMenu(returnFocus) {
  if (!menuOpen.value) return
  menuOpen.value = false
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  if (returnFocus) moreBtn.value?.focus()
}

function onMenuKeydown(e) {
  if (!menuOpen.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    closeMenu(true)
    return
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const items = menuItems()
  if (!items.length) return
  e.preventDefault()
  const i = items.indexOf(document.activeElement)
  const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
  items[next].focus()
}

// ─── Share ───────────────────────────────────────────────────────────────────
const phoneQuery = typeof window === 'undefined' ? null : (window.matchMedia?.(PHONE_QUERY) ?? null)
const isPhone = ref(Boolean(phoneQuery?.matches))
function onPhoneQueryChange(e) {
  isPhone.value = e.matches
}

const toast = ref('')
let toastTimer = null
function showToast(text) {
  clearTimeout(toastTimer)
  toast.value = text
  toastTimer = setTimeout(() => {
    toast.value = ''
  }, TOAST_MS)
}

async function onShare() {
  const p = person.value
  if (!p) return
  // Phones get the system share sheet; desktops copy. 'shared'/'cancelled' need no toast.
  const result = await shareLink(`${window.location.origin}/person/${p.id}`, p.name, undefined, {
    preferShare: isPhone.value,
  })
  if (result === 'copied') showToast(t('tree.shareCopied'))
  else if (result === 'failed') showToast(t('tree.shareFailed'))
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────
// Reload on every :id change (ancestor/child/sibling links stay on this page);
// ignore param changes while the page is leaving for another route.
watch(
  () => route.params.id,
  (raw) => {
    if (route.name === ROUTE_NAME) load(parseId(raw))
  },
  { immediate: true },
)

// «Потомки» on the phone's tree card opens /person/:id#children: once the
// page is ready, bring the children section into view.
watch(
  [pageState, () => route.hash],
  async ([state, hash]) => {
    if (state !== 'ready' || hash !== '#children') return
    await nextTick()
    document.getElementById('children')?.scrollIntoView?.({ block: 'start' })
  },
  { immediate: true },
)

// The signed-in user changed (tree store reset): what this page shows was
// loaded for the previous one, so load it again.
watch(
  () => treeStore.epoch,
  () => {
    if (route.name === ROUTE_NAME) load(parseId(route.params.id))
  },
)

onMounted(() => {
  phoneQuery?.addEventListener?.('change', onPhoneQueryChange)
})

onBeforeUnmount(() => {
  bumpAll()
  closeMenu(false)
  phoneQuery?.removeEventListener?.('change', onPhoneQueryChange)
  clearTimeout(toastTimer)
})
</script>

<style scoped>
/* Board ProfileB: paper page (--bg-2), content 1160 centered, padding 28 0,
   grid 300px | 1fr with gap 24; white cards, 1px --line border, radius 16. */
.profile-page {
  padding: 28px 16px;
}
.profile {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  align-items: start;
  gap: 24px;
  max-width: 1160px;
  margin: 0 auto;
}
.profile .card,
.profile__not-found {
  margin-bottom: 0;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: none;
}
.profile__line {
  align-self: start;
}
.profile__main {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}

/* ── name card ────────────────────────────────────────────────────────── */
.profile__head {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 24px 28px;
}
.profile__title-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.profile__name {
  margin: 0;
  font-size: 32px;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.profile__gen {
  font-size: 15px;
  color: var(--text-2);
}
.profile__main .profile__note { margin-bottom: 0; }
.profile__badge { align-self: center; }
.profile__badge--pending { color: var(--warn); }
.profile__badge--rejected { color: var(--danger); }
.profile__badge--private { color: var(--text-2); }
.profile__mother {
  align-self: center;
  color: var(--accent);
}

.profile__lines {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.profile__alt,
.profile__kin,
.profile__designation {
  margin: 0;
  font-size: 15px;
  line-height: 1.45;
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.profile__alt-name {
  font-weight: 600;
  color: var(--text);
}

.profile__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.profile__act {
  min-height: 44px;
  padding: 12px 18px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 500;
}
.profile__act.btn-primary { font-weight: 600; }
.profile__act.btn-ghost {
  border-color: var(--node-leaf-border);
  color: var(--text);
}

.profile__more {
  position: relative;
}
.profile__more-btn {
  width: 44px;
  padding: 0;
  color: var(--text-2);
}
.profile__more-btn[aria-expanded='true'] {
  background: var(--bg-2);
  color: var(--text);
}
.profile__menu {
  position: absolute;
  top: 48px;
  right: 0;
  z-index: 10;
  min-width: 190px;
  padding: 4px;
  list-style: none;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-2);
}
.profile__menu-item {
  display: block;
  width: 100%;
  padding: 8px 12px;
  background: none;
  border: none;
  box-shadow: none;
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  border-radius: 6px;
  color: var(--text);
  font-size: 14px;
  font-weight: 500;
}
.profile__menu-item:hover,
.profile__menu-item:focus-visible {
  background: var(--bg-2);
  color: var(--text);
}

/* ── sections ─────────────────────────────────────────────────────────── */
.profile__section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px 28px;
}
.profile__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.profile__sibs-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  margin: -12px 0;
  padding: 0 2px;
  background: none;
  border: 0;
  color: var(--accent);
  font: 600 14px var(--font);
  cursor: pointer;
}
.profile__sibs-toggle:hover { color: var(--accent-hover); }
.profile__sibs-chevron { transition: transform 0.15s ease; }
.profile__sibs-toggle[aria-expanded='true'] .profile__sibs-chevron { transform: rotate(90deg); }
.profile__meta {
  margin: 0;
  font-size: 14px;
  line-height: 1.45;
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.profile__section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-2);
}

.profile__empty {
  font-size: 14px;
  color: var(--text-2);
}
.profile__empty-link {
  margin-left: 6px;
  font-weight: 600;
}

.profile__groups {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.profile__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.profile__group-title {
  margin: 0;
  font-size: 13px;
  font-weight: 400;
  color: var(--text-2);
}
.profile__group-title a { font-weight: 600; }
.profile__empty--group { font-size: 14px; }

.profile__field + .profile__field {
  margin-top: 4px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
.profile__field-label {
  margin-bottom: 4px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-2);
}
.profile__text {
  font-size: 15px;
  line-height: 1.6;
  color: var(--text);
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.profile__list-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 14px;
  color: var(--danger);
}
.profile__retry {
  padding: 2px 8px;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--accent);
  font: 500 14px var(--font);
  cursor: pointer;
}
.profile__retry:hover {
  background: var(--bg-2);
  color: var(--accent-hover);
}

/* ── skeletons ────────────────────────────────────────────────────────── */
.profile__chips-sk {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.profile__chips-sk span,
.profile__sk {
  display: block;
  background: var(--bg-2);
  animation: profile-pulse 1.2s ease-in-out infinite alternate;
}
.profile__chips-sk span {
  width: 110px;
  height: 36px;
  border-radius: 999px;
}
.profile--skeleton .profile__head { gap: 12px; }
.profile__sk { border-radius: 7px; }
.profile__sk--title { width: 45%; height: 32px; }
.profile__sk--line { width: 30%; height: 14px; }
.profile__sk--short { width: 20%; }
.profile__sk-card { min-height: 220px; }
@keyframes profile-pulse {
  from { opacity: 1; }
  to { opacity: 0.45; }
}
@media (prefers-reduced-motion: reduce) {
  .profile__chips-sk span,
  .profile__sk { animation: none; }
}

/* ── not found ────────────────────────────────────────────────────────── */
.profile__not-found {
  max-width: 520px;
  margin: 48px auto 0;
  padding: 40px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
  text-align: center;
  font-size: 16px;
  color: var(--text-2);
}

/* ── share toast ──────────────────────────────────────────────────────── */
.profile__toast-region {
  position: fixed;
  left: 50%;
  bottom: 24px;
  z-index: 40;
  transform: translateX(-50%);
  pointer-events: none;
}
.profile__toast {
  padding: 10px 16px;
  background: var(--text);
  color: var(--bg);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-2);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
}

/* ── below 900px: one column — name card, line, children, siblings, info ── */
@media (max-width: 900px) {
  .profile {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
  }
  /* the right column's cards join the page column; the name card goes first */
  .profile__main { display: contents; }
  .profile__head, .profile__note { order: -1; }
  .profile__line { align-self: stretch; }
}

/* ── phone (board ProfilePhone, 390) ──────────────────────────────────── */
@media (max-width: 640px) {
  .profile-page { padding: 16px; }
  .profile { gap: 12px; }
  .profile__head {
    gap: 12px;
    padding: 18px;
  }
  .profile__title-row { gap: 2px 10px; }
  .profile__name { font-size: 24px; line-height: 1.25; }
  .profile__gen { font-size: 14px; }
  .profile__lines { gap: 4px; }
  .profile__alt,
  .profile__kin,
  .profile__designation { font-size: 14px; }
  /* equal widths, but never narrower than the label: at 320px the row wraps
     instead of clipping «Как связаны?» */
  .profile__actions { gap: 8px; }
  .profile__act {
    flex: 1 1 0;
    min-width: max-content;
    padding: 12px 8px;
    white-space: nowrap;
  }
  .profile__share--icon,
  .profile__more,
  .profile__more-btn {
    flex: 0 0 46px;
    width: 46px;
    padding: 0;
  }
  .profile__section {
    gap: 10px;
    padding: 14px 18px;
  }
  .profile__menu-item {
    min-height: 44px;
    display: flex;
    align-items: center;
  }
  .profile__section-title { font-size: 14px; }
  /* ProfilePhone chips: 13px, 30px tall, gap 6 — only on this page */
  .profile :deep(.chips) { gap: 6px; }
  .profile :deep(.chip) {
    min-height: 30px;
    padding: 0 11px;
    font-size: 13px;
  }
}
</style>
