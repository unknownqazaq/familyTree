<template>
  <Teleport to="body">
    <div class="family">
      <div class="family__scrim" @click="requestClose"></div>
      <section
        ref="panel"
        class="family__panel"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-busy="loading || sending ? 'true' : undefined"
      >
        <header class="family__head">
          <div class="family__heading">
            <h2 :id="titleId" ref="titleEl" tabindex="-1" class="family__title">{{ title }}</h2>
            <p v-if="draft" class="family__sub">{{ subtitle }}</p>
          </div>
          <button type="button" class="family__close" :aria-label="t('family.close')" @click="requestClose">×</button>
        </header>

        <div ref="body" class="family__body">
          <!-- Stays on the page while empty, or screen readers miss the first message. -->
          <div class="family__status" role="status" aria-live="polite">
            <p v-if="loading" class="family__state">{{ t('family.loading') }}</p>
            <p v-if="notice && view === 'edit'" class="family__note family__note--warn">{{ notice }}</p>
          </div>

          <div v-if="failure" class="family__state">
            <p role="alert">{{ t(failure === 'missing' ? 'family.missing' : 'family.loadFailed') }}</p>
            <button v-if="failure !== 'missing'" type="button" class="btn btn-primary" @click="load">{{ t('tree.retry') }}</button>
          </div>

          <div v-if="unsure && (unsure.elsewhere.length || twinWives.length)" class="family__note family__note--warn family__unsure" role="note">
            <template v-if="unsure.elsewhere.length">
              <p>{{ t('family.unsureElsewhere') }}</p>
              <ul class="family__skipped">
                <li v-for="{ parent, names } in unsure.elsewhere" :key="parent.id">
                  {{ names.join(', ') }} · <router-link :to="{ name: 'tree-family', params: { id: parent.id } }" replace>{{ t('family.openFamily', { name: parent.name }) }}</router-link>
                </li>
              </ul>
            </template>
            <p v-if="twinWives.length">{{ t('family.unsureWives', { names: twinWives.join(', ') }) }}</p>
          </div>

          <template v-if="draft && view === 'edit'">
            <div v-if="topError" class="family__note family__note--error" role="alert">
              <p>{{ topError.text }}</p>
              <button v-if="topError.drop" type="button" class="family__pill" @click="dropChange(topError.drop)">{{ t('family.dropChange') }}</button>
            </div>
            <div v-if="draft.skipped.length" class="family__note family__note--warn" role="note">
              <template v-if="skippedHere.length">
                <p>{{ t('family.skipped') }}</p>
                <ul class="family__skipped">
                  <li v-for="(s, i) in skippedHere" :key="i">{{ s.name }}: {{ t(`family.skippedAction.${s.action}`) }}</li>
                </ul>
              </template>
              <template v-if="declinedElsewhere.length">
                <p>{{ t('family.declinedElsewhere') }}</p>
                <ul class="family__skipped">
                  <li v-for="(s, i) in declinedElsewhere" :key="i">
                    {{ s.name }}<template v-if="!['add', 'resubmit'].includes(s.action)">: {{ t(`family.skippedAction.${s.action}`) }}</template> · <router-link :to="{ name: 'tree-family', params: { id: s.parent.id }, query: { from: route.query.from } }" replace>{{ t('family.openFamily', { name: s.parent.name }) }}</router-link>
                  </li>
                </ul>
              </template>
            </div>
            <router-link v-if="draft.family.can_edit_head" class="family__link" :to="{ name: 'edit-person', params: { id: draft.head.id } }">
              {{ t('family.headLink', { name: headName }) }} →
            </router-link>
            <p v-for="note in headNotes" :key="note.text" class="family__note">
              {{ note.text }} <router-link v-if="note.link" :to="{ name: 'moderation' }">{{ note.link }}</router-link>
            </p>
            <p v-if="alphabetLine" :class="['family__hint', { 'is-over': alphabetLine === 'over' }]">{{ t('family.alphabet') }}</p>

            <ol v-if="wives.length" class="family__list" :aria-label="t('family.wives')">
              <li v-for="(w, i) in wives" :key="w.key">
                <FamilyRow :ref="(el) => setRowRef(w.key, el)" v-bind="rowProps(w, i)" v-on="rowEvents(w)" />
                <p v-if="groupHint(w.key)" class="family__hint family__hint--group">{{ t('family.alphabet') }}</p>
                <ol v-if="childrenOf(w.key).length" class="family__list family__list--nested" :aria-label="t('family.childrenOf', { name: labelOf(w) })">
                  <li v-for="(c, j) in childrenOf(w.key)" :key="c.key">
                    <FamilyRow :ref="(el) => setRowRef(c.key, el)" v-bind="rowProps(c, j)" v-on="rowEvents(c)" />
                  </li>
                </ol>
              </li>
            </ol>

            <div v-if="wives.length && (canAdd || childrenOf(draft.head.key).length)" class="family__group">
              <h3 :id="`${titleId}-none`" class="family__group-title">{{ t('family.noMother') }}</h3>
              <button
                v-if="canAdd && !phone"
                type="button"
                class="family__dashed family__dashed--small"
                :aria-label="t('family.addChildNoMother')"
                @click="add({ parentKey: draft.head.key })"
              >{{ t('family.addChildTo') }}</button>
            </div>
            <p v-if="wives.length && groupHint(draft.head.key)" class="family__hint family__hint--group">{{ t('family.alphabet') }}</p>
            <ol
              v-if="childrenOf(draft.head.key).length"
              :class="['family__list', { 'family__list--nested': wives.length }]"
              :aria-labelledby="wives.length ? `${titleId}-none` : titleId"
            >
              <li v-for="(c, j) in childrenOf(draft.head.key)" :key="c.key">
                <FamilyRow :ref="(el) => setRowRef(c.key, el)" v-bind="rowProps(c, j)" v-on="rowEvents(c)" />
              </li>
            </ol>

            <div v-if="canAdd && !phone && !wives.length" class="family__adds">
              <button type="button" class="family__dashed" @click="add({ parentKey: draft.head.key })">{{ t('family.addChild') }}</button>
              <button v-if="canAddWife" type="button" class="family__dashed" @click="add({ kind: 'wife', parentKey: draft.head.key })">{{ t('family.addWife') }}</button>
            </div>
          </template>

          <FamilyReview
            v-if="draft && view === 'review'"
            ref="reviewEl"
            :review="reviewLines"
            :direct="directLines"
            :has-source="hasSource"
            :source="draft.source"
            :source-error="sourceError"
            :sending="sending"
            @update:source="setSource"
          />
        </div>

        <footer v-if="draft && view === 'edit'" class="family__foot">
          <div v-if="canAdd && phone" class="family__adds">
            <button type="button" class="family__dashed" @click="add({ parentKey: draft.head.key })">{{ t('family.addChildShort') }}</button>
            <button v-if="canAddWife" type="button" class="family__dashed" @click="add({ kind: 'wife', parentKey: draft.head.key })">{{ t('family.addWifeShort') }}</button>
          </div>
          <div class="family__actions">
            <button v-if="canAddWife && wives.length && !phone" type="button" class="family__dashed family__dashed--foot" @click="add({ kind: 'wife', parentKey: draft.head.key })">{{ t('family.addWife') }}</button>
            <button v-if="!phone" type="button" class="btn btn-ghost" @click="requestClose">{{ t('common.cancel') }}</button>
            <button type="button" class="btn btn-primary family__main" :disabled="!dirty" @click="toReview">{{ reviewLabel }}</button>
          </div>
        </footer>
        <footer v-else-if="draft" class="family__foot">
          <!-- Stays on the page while empty, or screen readers miss the message. -->
          <div role="status" aria-live="polite">
            <p v-if="sending" class="family__note">{{ t('family.sendingWait') }}</p>
          </div>
          <p v-if="goesToModerator && !sending" class="family__note"><RequestsHint keypath="family.treeLater" /></p>
          <div v-if="sendError" class="family__note family__note--error" role="alert">
            {{ sendError.text }}
            <a v-if="sendError.signIn" href="/login" target="_blank" rel="noopener">{{ t('family.signIn') }}</a>
          </div>
          <div class="family__actions">
            <button type="button" class="btn btn-ghost" :disabled="sending" @click="toEdit()">← {{ t(phone ? 'family.backShort' : 'family.back') }}</button>
            <button ref="sendBtn" type="button" class="btn btn-primary family__main" :disabled="sending" :aria-busy="sending ? 'true' : undefined" @click="send">{{ sendLabel }}</button>
          </div>
        </footer>
      </section>

      <MoveDialog
        v-if="moving"
        :title="t(moving.all ? 'family.moveAllTitle' : 'family.moveTitle', { name: labelOf(moving.row) })"
        :hint="t(moving.wife ? 'family.moveWifeHint' : 'family.moveHint')"
        :confirm-label="t(moving.all ? 'family.moveAllConfirm' : 'family.moveConfirm')"
        :options="moving.options"
        :error="moving.error"
        :busy="moving.busy"
        @pick="moving.error = ''"
        @confirm="confirmMove"
        @cancel="endMove"
      />
      <ConfirmDialog
        :open="asking"
        :title="t('family.leaveTitle')"
        :message="t('family.leaveText')"
        :confirm-label="t('family.close')"
        danger
        @confirm="answerLeave(true)"
        @cancel="answerLeave(false)"
      />
    </div>
  </Teleport>
</template>

<script setup>
/**
 * A family over the tree: the wives and the children as one list, edited
 * together and sent in one go. The draft and all its rules are in
 * utils/family.js; this component shows it, loads it and sends it.
 * `?add=1` starts with an empty row, `?from=<id>` puts back what was declined
 * in that request.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import api from '../../api'
import { useAuthStore } from '../../stores/auth'
import { useModalKeys } from '../../composables/useModalKeys'
import {
  addedElsewhere, addRow, affectedParents, buildDraft, canStep, deleteBlock, deleteRow, dropOutsider, duplicates, isDirty, kidsToMove, knownWives,
  mayDelete, moveKids, moveRow, mustBePrivate, nameOf, orderState, rebase, refKey, restoreRow, rowState, setParent,
  setPrivate, summary, toChanges, validate,
} from '../../utils/family'
import { compactCrumbs } from '../../utils/crumbs'
import { displayName, isWife } from '../../utils/lineage'
import { parseId } from '../../utils/treeNav'
import RequestsHint from '../requests/RequestsHint.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import FamilyReview from './FamilyReview.vue'
import FamilyRow from './FamilyRow.vue'
import MoveDialog from './MoveDialog.vue'

const props = defineProps({
  /** Whose family: a wife opens that of her husband at her block. */
  personId: { type: Number, required: true },
})
/** `changed`: nobody knows whether it was this save, but the children of these are others now. */
const emit = defineEmits(['close', 'saved', 'changed'])

const MAX_SOURCE = 500
/** A save that takes longer has an unknown outcome. */
const SEND_MS = 30_000
const READ_MS = 15_000
const PHONE_QUERY = '(max-width: 640px)'

const { t, te } = useI18n()
const route = useRoute()
const authStore = useAuthStore()

const titleId = `family-${useId()}`
const panel = ref(null)
const body = ref(null)
const titleEl = ref(null)
const reviewEl = ref(null)
const sendBtn = ref(null)

const draft = ref(null)
const loading = ref(false)
/** 'missing' | 'failed': there is nothing to show. */
const failure = ref(null)
const view = ref('edit')
/** As it was when the family was read: a session that ends must not turn it into another panel. */
const staff = ref(false)
let alive = true

// ─── Phone ───────────────────────────────────────────────────────────────────
const phoneQuery = window.matchMedia?.(PHONE_QUERY) ?? null
const phone = ref(Boolean(phoneQuery?.matches))
const onPhoneChange = (e) => { phone.value = e.matches }

// ─── Loading ─────────────────────────────────────────────────────────────────
/** What the request `?from` asked for and did not get; null when it cannot be read. */
async function readDeclined(id) {
  try {
    const { data } = await api.get(`/requests/${id}`)
    return ['partial', 'declined'].includes(data?.status) ? data.items ?? [] : []
  } catch {
    return null
  }
}

async function load() {
  if (loading.value) return
  if (!Number.isInteger(props.personId)) {
    failure.value = 'missing'
    return
  }
  loading.value = true
  failure.value = null
  const from = parseId(route.query.from)
  try {
    const [{ data }, declined] = await Promise.all([api.get(`/families/${props.personId}`), from ? readDeclined(from) : []])
    if (!alive) return
    staff.value = authStore.isStaff
    draft.value = buildDraft(data, { declined: declined ?? [] })
    if (!declined) notice.value = t('family.requestFailed')
  } catch (e) {
    if (alive) failure.value = [400, 403, 404].includes(e?.response?.status) ? 'missing' : 'failed'
    return
  } finally {
    loading.value = false
  }
  await nextTick()
  if (!alive) return
  const wife = openedWife()
  if (wife) rowEls.get(wife.key)?.$el?.scrollIntoView?.({ block: 'start' })
  if (route.query.add) startAdding()
}

/** The wife whose page or pill has led here. */
const openedWife = () => wives.value.find((w) => w.id === props.personId)

/** `?add=1`: an empty row to type in, the one that is there already if any. */
function startAdding() {
  const wife = openedWife()
  if (!canAdd.value || wife?.locked || wife?.deleted) return
  const parentKey = wife ? wife.key : draft.value.head.key
  const empty = childrenOf(parentKey).find((r) => !r.id && !r.deleted && !r.movedTo && !r.name.trim())
  if (empty) focusRow(empty.key)
  else add({ parentKey })
}
watch(
  () => route.query.add,
  (isOn) => {
    // The address may already be of another family, whose panel comes next.
    if (!isOn || !draft.value || sending.value || parseId(route.params.id) !== props.personId) return
    view.value = 'edit'
    startAdding()
  },
)

// ─── What is shown ───────────────────────────────────────────────────────────
const headName = computed(() => (draft.value ? nameOf(draft.value, draft.value.head.key) : ''))
const labelOf = (row) => nameOf(draft.value, row.key) || t('family.unnamed')

const title = computed(() => {
  if (!draft.value) return t('family.titlePlain')
  if (view.value === 'edit') return t('family.title', { name: headName.value })
  if (phone.value) return t('family.reviewTitleShort')
  return t(goesToModerator.value ? 'family.reviewTitle' : 'family.reviewTitleSave')
})

/** «3 колено · Керей › Абақ › Сақаба»; on phones the number of children instead of the line. */
const subtitle = computed(() => {
  if (view.value === 'review') return `${t('family.title', { name: headName.value })} · ${t('family.changesN', count.value)}`
  const { generation, path, children, head } = draft.value.family
  // The server sends only the nearest ancestors: a long line has no beginning here.
  const isCut = generation > path.length + 1
  const crumbs = isCut ? [{ gap: true }, ...path.slice(-3), head] : compactCrumbs([...path, head], 2, 2)
  const line = crumbs.map((p) => (p.gap ? '…' : displayName(p))).join(' › ')
  return [
    generation ? t('tree.generation', { n: generation }) : '',
    phone.value ? t('tree.childrenN', children.length) : line,
  ].filter(Boolean).join(' · ')
})

const wives = computed(() => (draft.value ? draft.value.rows.filter(isWife) : []))
const childrenOf = (parentKey) => draft.value.rows.filter((r) => !isWife(r) && r.parentKey === parentKey)

const canAdd = computed(() => !draft.value.head.locked && !draft.value.head.deleted)
const canAddWife = computed(() => canAdd.value && !isWife(draft.value.head) && draft.value.head.gender !== 'f')

/** Those who stand in another family are there already: doing it again would make a second record. */
const declinedElsewhere = computed(() => draft.value.skipped.filter((s) => s.parent))
const skippedHere = computed(() => draft.value.skipped.filter((s) => !s.parent))

const headNotes = computed(() => {
  const { head, onlyPrivate } = draft.value
  const name = headName.value
  const notes = []
  if (head.deleted) notes.push({ text: t('family.headDeleted', { name }) })
  if (head.locked) {
    notes.push(staff.value ? { text: t('family.lockedHeadStaff'), link: t('family.lockedLink') } : { text: t('family.lockedHeadUser') })
  } else if (onlyPrivate) notes.push({ text: t('family.onlyPrivate', { name }) })
  else if (head.was.status === 'rejected' && !staff.value) {
    notes.push({ text: t('family.headRejected', { name }) })
    if (head.was.note) notes.push({ text: t('family.rejectedWhy', { reason: head.was.note }) })
  }
  if (conflicts.value.has(head.key)) notes.push({ text: t('family.conflictHead', { name }) })
  return notes
})

/** Of each list long enough to have an order. */
const orders = computed(() => {
  const keys = [draft.value.head.key, ...wives.value.map((w) => w.key)].filter((key) => childrenOf(key).length > 1)
  return new Map(keys.map((key) => [key, orderState(draft.value, key)]))
})
/**
 * One line for the whole family while no list was ever put in order. The first
 * arrow only hides it ('over'): the rows must not jump under the finger.
 */
const alphabetLine = computed(() => {
  const states = [...orders.value.values()]
  if (!canAdd.value || !states.length || states.includes('set')) return null
  return states.includes('moved') ? 'over' : 'on'
})
const groupHint = (key) => canAdd.value && !alphabetLine.value && orders.value.get(key) === 'alphabet'

const namesakes = computed(() => duplicates(draft.value))
/** `Short` for the list before sending: there is nothing to keep any more. */
function duplicateText(key, short = '') {
  const other = namesakes.value.get(key)
  if (!other) return ''
  const row = draft.value.rows.find((r) => r.key === other.key)
  const name = draft.value.rows.find((r) => r.key === key).name.trim()
  const { parentKey } = row
  if (!wives.value.length || parentKey === draft.value.head.key) return t(`family.duplicate${short}`, { name, n: other.n })
  return t(`family.duplicate${short}At`, { name, n: other.n, mother: labelOf({ key: parentKey }) })
}

// ─── Rows ────────────────────────────────────────────────────────────────────
const rowEls = new Map()
function setRowRef(key, el) {
  if (el) rowEls.set(key, el)
  else rowEls.delete(key)
}
const focusRow = (key) => nextTick(() => rowEls.get(key)?.focusName())

/** Faults found here or by the server, by row: the text to show. */
const errors = ref(new Map())
/** Rows to look at again after somebody else's change. */
const conflicts = ref(new Set())
/** Whose deletion was refused just now: their row explains why. */
const refused = ref(null)
/** Children of those who are not parents here, once they were asked for. */
const loadedKids = new Map()
const kidsOf = (id) => loadedKids.get(id)

/** Somebody was put back under a person who is still marked. */
const blockOf = (row) => (row.deleted || refused.value === row.key ? deleteBlock(draft.value, row.key, kidsOf) : 0)

function rowProps(row, index) {
  const d = draft.value
  const parent = d.rows.find((r) => r.key === row.parentKey) ?? d.head
  const isFixed = row.locked || row.deleted || parent.locked || parent.deleted
  return {
    row,
    number: index + 1,
    state: rowState(d, row),
    duplicate: duplicateText(row.key),
    movedTo: row.movedTo ? row.movedTo.name || nameOf(d, refKey(row.movedTo)) : '',
    error: errors.value.get(row.key) ?? '',
    conflict: conflicts.value.has(row.key),
    blocked: blockOf(row),
    mothers: isWife(row) ? [] : mothersFor(row),
    mustHide: !row.id && mustBePrivate(d, row),
    canUp: !isFixed && canStep(d, row.key, -1),
    canDown: !isFixed && canStep(d, row.key, 1),
    canDelete: mayDelete(row, { staff: staff.value }),
    canAdd: canAdd.value && !row.locked && !row.deleted,
    staff: staff.value,
    phone: phone.value,
  }
}

function mothersFor(row) {
  const list = wives.value.filter((w) => w.key === row.parentKey || (!w.deleted && !w.locked && nameOf(draft.value, w.key)))
  if (!list.length) return []
  return [...list.map((w) => ({ key: w.key, name: labelOf(w) })), { key: draft.value.head.key, name: t('family.motherNone') }]
}

/** The author has looked at the row: what was said about it is over. */
function touch(row) {
  errors.value.delete(row.key)
  conflicts.value.delete(row.key)
  if (refused.value === row.key) refused.value = null
  topError.value = null
}

function rowEvents(row) {
  return {
    'update:name': (name) => { touch(row); row.name = name },
    'update:gender': (gender) => { touch(row); row.gender = gender },
    step: (by) => { touch(row); moveRow(draft.value, row.key, by) },
    enter: () => onEnter(row),
    remove: () => remove(row),
    restore: () => { touch(row); restoreRow(draft.value, row.key) },
    'add-child': () => add({ parentKey: row.key }),
    private: (on) => { touch(row); setPrivate(draft.value, row.key, on) },
    resubmit: (on) => { touch(row); row.resubmit = on },
    mother: (key) => { touch(row); place(row, key) },
    'move-back': () => { touch(row); place(row, row.was.parentKey) },
    move: () => startMove(row),
    'move-all': () => startMove(row, true),
  }
}

/** Within the family. The row may go to another list, and the focus with it. */
async function place(row, parentKey) {
  if (!setParent(draft.value, row.key, parentKey)) errors.value.set(row.key, t('family.cannotMove'))
  await nextTick()
  rowEls.get(row.key)?.focusMenu()
}

function add(where) {
  const key = addRow(draft.value, where)
  focusRow(key)
}

/** Enter in the last new row begins the next one. */
function onEnter(row) {
  const list = isWife(row) ? wives.value : childrenOf(row.parentKey)
  if (row.id || row.deleted || !row.name.trim() || list[list.length - 1]?.key !== row.key) return
  add({ kind: row.kind, parentKey: row.parentKey })
}

async function remove(row) {
  touch(row)
  const order = draft.value.rows.map((r) => r.key)
  if (!deleteRow(draft.value, row.key, kidsOf)) {
    refused.value = row.key
    return
  }
  if (draft.value.rows.some((r) => r.key === row.key)) return
  // An empty row is gone and took the focus with it.
  await nextTick()
  const near = order.slice(0, order.indexOf(row.key)).reverse().find((key) => rowEls.has(key))
  if (near) rowEls.get(near).focusName()
  else titleEl.value?.focus()
}

// ─── Moving to somebody else ─────────────────────────────────────────────────
/** { row, all, wife, options, error, busy } while the dialog is open. */
const moving = ref(null)

function startMove(row, all = false) {
  const d = draft.value
  const others = wives.value.filter((w) => w.key !== row.key && !w.deleted && !w.locked && nameOf(d, w.key))
  moving.value = {
    row,
    all,
    wife: isWife(row) && !all,
    // The children of a wife stay in the family as a rule.
    options: all && isWife(row)
      ? [...others.map((w) => ({ key: w.key, name: labelOf(w) })), { key: d.head.key, name: t('family.noMother') }]
      : [],
    error: '',
    busy: false,
  }
}

async function endMove() {
  const { key } = moving.value.row
  moving.value = null
  await nextTick()
  rowEls.get(key)?.focusMenu()
}

/** The children and wives of somebody whose family this is not. */
async function loadKids(id) {
  if (loadedKids.has(id)) return true
  try {
    const { data } = await api.get(`/families/${id}`)
    loadedKids.set(id, [...data.wives, ...data.children].filter((p) => p.parent_id === id))
    return true
  } catch {
    return false
  }
}

async function confirmMove(person) {
  const move = moving.value
  if (!move || move.busy) return
  const d = draft.value
  const { row } = move
  const { id, name, access, status, kind, gender } = person
  const target = person.key ?? { id, name, access, status, kind, gender }
  if (move.all && row.id && !isWife(row)) {
    move.busy = true
    const isLoaded = await loadKids(row.id)
    // Closed, or the family was read anew meanwhile.
    if (!alive || moving.value !== move || draft.value !== d) return
    move.busy = false
    if (!isLoaded) {
      move.error = t('family.kidsFailed')
      return
    }
  }
  const isDone = move.all
    ? moveKids(d, row.key, kidsToMove(d, row.key, kidsOf(row.id)), target)
    : setParent(d, row.key, target)
  if (!isDone) {
    move.error = t(move.wife ? 'family.cannotMoveWife' : 'family.cannotMove')
    return
  }
  touch(row)
  if (move.all) deleteRow(d, row.key, kidsOf)
  endMove()
}

// ─── Review ──────────────────────────────────────────────────────────────────
const lines = computed(() => (draft.value ? summary(draft.value, { staff: staff.value }) : { review: [], direct: [] }))
const count = computed(() => lines.value.review.length + lines.value.direct.length)
const goesToModerator = computed(() => lines.value.review.length > 0)
const dirty = computed(() => !!draft.value && isDirty(draft.value))

const NOTES = {
  duplicate: (line) => duplicateText(line.key, 'Short'),
  private: () => t('change.private'),
  children_stay: (line) => t('change.childrenStay', { n: line.now.childrenCount }),
  resubmit: () => t('change.resubmitted'),
}
const inWords = (line) => ({ ...line, notes: line.notes.map((code) => NOTES[code](line)).filter(Boolean) })
const reviewLines = computed(() => lines.value.review.map(inWords))
const directLines = computed(() => lines.value.direct.map(inWords))

const reviewLabel = computed(() => {
  // Nothing is changed yet: what an ordinary edit of this family will need.
  const isReview = count.value ? goesToModerator.value : !staff.value && !draft.value.onlyPrivate
  const key = isReview ? 'review' : 'save'
  return dirty.value && count.value ? t(`family.${key}`, { n: count.value }) : t(`family.${key}Plain`)
})
const sendLabel = computed(() => {
  if (sending.value) return goesToModerator.value ? t('family.sending') : t('common.saving')
  if (!goesToModerator.value) return t('family.savePlain')
  return t(phone.value ? 'family.sendShort' : 'family.send')
})

/** Also while the request holds only new people, who are no changes any more. */
const hasSource = computed(() => !staff.value && (goesToModerator.value || !!draft.value.family.request))
const sourceLength = computed(() => [...draft.value.source.trim()].length)
const sourceError = computed(() => (hasSource.value && sourceLength.value > MAX_SOURCE ? t('family.sourceTooLong', { n: sourceLength.value }) : ''))
function setSource(text) {
  draft.value.source = text
}

const FAULTS = { nameRequired: 'family.code.name_required', nameTooLong: 'family.code.name_too_long' }

let editScroll = 0
async function toReview() {
  const d = draft.value
  errors.value = new Map([...validate(d)].map(([key, fault]) => [key, t(FAULTS[fault])]))
  const wrong = d.rows.find((r) => errors.value.has(r.key) || (r.deleted && blockOf(r) > 0))
  if (wrong) {
    focusRow(wrong.key)
    return
  }
  topError.value = null
  sendError.value = null
  editScroll = body.value.scrollTop
  view.value = 'review'
  await nextTick()
  body.value.scrollTop = 0
  titleEl.value?.focus()
}

async function toEdit(scrollTop = editScroll) {
  view.value = 'edit'
  await nextTick()
  body.value.scrollTop = scrollTop
  titleEl.value?.focus({ preventScroll: true })
}

// ─── Sending ─────────────────────────────────────────────────────────────────
const sending = ref(false)
/** Above the rows, about somebody who has none: { text, drop }. */
const topError = ref(null)
/** Next to the button: the same can be sent again. { text, signIn } */
const sendError = ref(null)
/** What has happened to the family meanwhile. */
const notice = ref('')
/**
 * After a send without an answer, until one goes through: what may have been
 * saved although this family does not show it.
 * { elsewhere: { parent: { id, name }, names: string[] }[], isReread: boolean }
 */
const unsure = ref(null)
/** Only once the family was read again: before that she is no news. */
const twinWives = computed(() => (unsure.value?.isReread ? knownWives(draft.value) : []))

function rememberUnsure(d) {
  const elsewhere = unsure.value?.elsewhere ?? []
  for (const { name, parent } of addedElsewhere(d)) {
    const known = elsewhere.find((e) => e.parent.id === parent.id)
    if (!known) elsewhere.push({ parent, names: [name] })
    else if (!known.names.includes(name)) known.names.push(name)
  }
  unsure.value = { elsewhere, isReread: unsure.value?.isReread ?? false }
  editScroll = 0 // the way back to the list begins at the notice
}

async function send() {
  if (sending.value) return
  if (sourceError.value) {
    reviewEl.value?.focusSource()
    return
  }
  const d = draft.value
  const body = {
    base: d.version,
    source: hasSource.value ? d.source.trim() : null, // null: as it was
    changes: toChanges(d, { staff: staff.value }),
  }
  sending.value = true
  sendError.value = null
  try {
    const { data } = await inTime((signal) => api.put(`/families/${d.head.id}`, body, { signal }), SEND_MS)
    if (!alive) return
    hasLeft = true
    unsure.value = null
    emit('saved', {
      requestId: data?.request_id ?? null,
      waits: goesToModerator.value, // an open request is there also when nothing new goes into it
      parentIds: affectedParents(d, { staff: staff.value, created: data?.created ?? {} }),
    })
  } catch (e) {
    if (alive) await onRefused(e)
  } finally {
    sending.value = false
    release(hasLeft)
  }
  // The button was disabled and has dropped the focus.
  await nextTick()
  if (alive && !hasLeft && !panel.value?.contains(document.activeElement)) sendBtn.value?.focus()
}

const NO_ANSWER = new Error('no answer in time')

/**
 * The request, given up after `ms`. Also when the session is being renewed
 * first: the signal keeps the request itself from going out later.
 * @param {(signal: AbortSignal) => Promise<any>} request
 */
function inTime(request, ms) {
  const controller = new AbortController()
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(NO_ANSWER)
      controller.abort()
    }, ms)
  })
  return Promise.race([request(controller.signal), late]).finally(() => clearTimeout(timer))
}

const SEND_ERRORS = { 401: 'session', 403: 'denied', 503: 'busy' }
const codeText = (code) => (te(`family.code.${code}`) ? t(`family.code.${code}`) : t('family.error.failed'))

async function onRefused(error) {
  const response = error?.response
  const { status, data } = response ?? {}
  if (status === 409) return readAnew()
  // The proxy has given up, the server may have saved all the same.
  if (error === NO_ANSWER || status === 502 || status === 504) {
    rememberUnsure(draft.value)
    return readAnew({ isUnknown: true })
  }
  if (status === 400) {
    const key = refKey(data?.ref)
    const text = codeText(data?.code ?? data?.error)
    if (key) return showFault(key, text)
    sendError.value = { text }
    return
  }
  if (status === 413) sendError.value = { text: codeText('too_many') }
  else if (!response) {
    rememberUnsure(draft.value) // it may have been lost on the way back
    sendError.value = { text: t('family.error.offline') }
  } else sendError.value = { text: t(`family.error.${SEND_ERRORS[status] ?? 'failed'}`), signIn: status === 401 }
}

/** The server refuses everything because of one person: show where. */
async function showFault(key, text) {
  const d = draft.value
  if (d.rows.some((r) => r.key === key)) {
    errors.value = new Map([[key, text]])
    view.value = 'edit'
    await focusRow(key)
    return
  }
  const name = nameOf(d, key)
  topError.value = {
    text: name ? t('family.about', { name, text }) : text,
    drop: [...d.outside.keys()].some((id) => refKey({ id }) === key) ? key : null,
  }
  await toEdit(0)
}

function dropChange(key) {
  dropOutsider(draft.value, key)
  topError.value = null
  titleEl.value?.focus()
}

/**
 * Somebody has changed the family: put the edits over the new one.
 * `isUnknown`: there was no answer, so it may have been this save.
 */
async function readAnew({ isUnknown = false } = {}) {
  const old = draft.value
  const elsewhere = isUnknown ? unsure.value.elsewhere : []
  let fresh
  try {
    ;({ data: fresh } = await inTime((signal) => api.get(`/families/${old.head.id}`, { signal }), READ_MS))
  } catch (e) {
    const ofKnown = e?.response?.status === 403 ? 'denied' : 'reload'
    const reason = !isUnknown ? ofKnown : elsewhere.length ? 'unknownElsewhere' : 'unknownReload'
    if (alive) sendError.value = { text: t(`family.error.${reason}`) }
    return
  }
  if (!alive) return
  if (isUnknown) {
    if (fresh.version === old.version) {
      // The version is not about those who are put under somebody else.
      sendError.value = { text: t(elsewhere.length ? 'family.error.unknownElsewhere' : 'family.error.unknown') }
      if (elsewhere.length) emit('changed', { parentIds: elsewhere.map((e) => e.parent.id) })
      return
    }
    emit('changed', { parentIds: affectedParents(old, { staff: staff.value }) })
  }
  if (unsure.value) unsure.value.isReread = true
  const { draft: next, conflicts: marked } = rebase(old, fresh)
  loadedKids.clear()
  draft.value = next
  conflicts.value = marked
  errors.value = new Map()
  refused.value = null
  const isHere = (key) => key === next.head.key || next.rows.some((r) => r.key === key)
  const gone = [...marked].filter((key) => !isHere(key)).map((key) => nameOf(old, key)).filter(Boolean)
  notice.value = [t(isUnknown ? 'family.unknownOutcome' : 'family.conflict'), gone.length && t('family.gone', { names: gone.join(', ') })].filter(Boolean).join(' ')
  await toEdit(0)
}

// ─── Leaving ─────────────────────────────────────────────────────────────────
const asking = ref(false)
/** Saved, or the author agreed to lose the edits. */
let hasLeft = false
let answer = null
/** The question is about a navigation, not about ×. */
let isOnTheWay = false

const hasEdits = () => !hasLeft && dirty.value

/** Those who want to leave while the edits are on their way. */
let held = []
function release(ok) {
  held.forEach((resolve) => resolve(ok))
  held = []
}

/**
 * Resolves to true when the panel may go; asks if there is something to lose.
 * While the edits are being sent nobody can say whether they are lost: waits
 * for the answer, and an error keeps the author here.
 */
function confirmLeave() {
  if (sending.value) return new Promise((resolve) => { held.push(resolve) })
  if (!hasEdits()) return Promise.resolve(true)
  return ask({ onTheWay: true })
}

function ask({ onTheWay = false } = {}) {
  answer?.(false) // a newer question
  asking.value = true
  isOnTheWay = onTheWay
  return new Promise((resolve) => { answer = resolve })
}

function answerLeave(ok) {
  asking.value = false
  answer?.(ok)
  answer = null
}

async function requestClose() {
  if (sending.value) return // a save closes the panel itself
  if (hasEdits() && !(await ask())) return
  hasLeft = true
  emit('close')
}

function onBeforeUnload(e) {
  if (!hasEdits()) return
  e.preventDefault()
  e.returnValue = '' // Chrome below 119
}

function onEsc() {
  if ([...rowEls.values()].some((el) => el.closeMenu())) return
  requestClose()
}
// The dialogs above the panel have keys of their own.
useModalKeys(panel, () => !asking.value && !moving.value, onEsc)

const opener = document.activeElement
onMounted(() => {
  phoneQuery?.addEventListener?.('change', onPhoneChange)
  window.addEventListener('beforeunload', onBeforeUnload)
  titleEl.value?.focus()
  load()
})
onBeforeUnmount(() => {
  alive = false
  answer?.(false)
  release(true)
  phoneQuery?.removeEventListener?.('change', onPhoneChange)
  window.removeEventListener('beforeunload', onBeforeUnload)
  if (opener?.isConnected && opener !== document.body) opener.focus()
})

defineExpose({
  confirmLeave,
  hasEdits,
  isSending: () => sending.value,
  /** The navigation that was held or asked about is gone: the router has cancelled it. */
  dropHeld: () => {
    release(true)
    if (asking.value && isOnTheWay) answerLeave(true)
  },
})
</script>

<style scoped>
.family { position: fixed; inset: 0; z-index: 200; }
.family__scrim {
  position: absolute;
  inset: 0;
  background: var(--scrim);
  animation: family-fade 0.2s ease;
}
.family__panel {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(600px, 100%);
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--text);
  box-shadow: var(--shadow-modal);
  animation: family-slide 0.2s ease;
}
@keyframes family-fade { from { opacity: 0; } }
@keyframes family-slide { from { transform: translateX(100%); } }
@media (prefers-reduced-motion: reduce) {
  .family__scrim, .family__panel { animation: none; }
}

.family__head { display: flex; align-items: flex-start; gap: 12px; padding: 24px 28px 10px; }
.family__heading { flex: 1; min-width: 0; }
.family__title { font-size: 24px; line-height: 1.25; overflow-wrap: anywhere; outline: none; }
.family__sub { margin-top: 4px; font-size: 14px; color: var(--text-2); overflow-wrap: anywhere; }
.family__close {
  flex: none;
  width: 40px;
  height: 40px;
  border: 1px solid var(--field-border);
  border-radius: var(--radius-field);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.family__close:hover { background: var(--bg-2); }

.family__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 28px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.family__status:not(:has(p)) { margin-bottom: -10px; } /* no gap for nothing */
.family__state { padding: 32px 0; text-align: center; color: var(--text-2); }
.family__state .btn { margin-top: 16px; }
.family__link { align-self: flex-start; font-size: 14px; text-decoration: underline; overflow-wrap: anywhere; }
.family__hint { font-size: 13px; color: var(--text-2); }
.family__hint.is-over { visibility: hidden; }
.family__hint--group { margin: 4px 0 4px 30px; }
.family__note {
  padding: 10px 14px;
  border-radius: 8px;
  background: var(--bg-2);
  color: var(--text-2);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.family__note a { text-decoration: underline; }
.family__note--warn, .family__foot .family__note { background: var(--mark-edit-bg); color: var(--mark-edit-text); }
.family__note--error, .family__foot .family__note--error { background: var(--mark-delete-bg); color: var(--mark-delete-text); }
.family__skipped { margin: 4px 0 0 18px; }
.family__pill {
  margin-top: 8px;
  min-height: 36px;
  padding: 4px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font: 500 13px var(--font);
  cursor: pointer;
}

.family__list { display: flex; flex-direction: column; gap: 4px; list-style: none; }
.family__list--nested { margin: 4px 0 0 30px; }
.family__list > li { min-width: 0; }
.family__group { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-left: 30px; }
.family__group + .family__list { margin-top: -4px; }
.family__group-title { font-size: 14px; font-weight: 400; color: var(--text-2); }

.family__adds { display: flex; gap: 8px; margin-top: 4px; }
.family__dashed {
  flex: 1;
  min-height: 44px;
  padding: 6px 12px;
  border: 1px dashed var(--accent);
  border-radius: var(--radius-field);
  background: var(--bg-2);
  color: var(--accent);
  font: 600 15px var(--font);
  cursor: pointer;
}
.family__dashed:hover { background: var(--node-branch-bg); color: var(--node-branch-text); }
.family__dashed--small { flex: none; min-height: 36px; width: 104px; border-radius: 8px; font-size: 13px; }
.family__dashed--foot { flex: none; padding: 6px 16px; margin-right: auto; }

.family__foot { display: flex; flex-direction: column; gap: 12px; padding: 12px 28px 24px; }
.family__foot > [role='status']:not(:has(p)) { margin-bottom: -12px; }
.family__actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
.family__actions .btn { min-height: 44px; }

@media (max-width: 640px) {
  .family__head { padding: 14px 16px 12px; border-bottom: 1px solid var(--line); }
  .family__title { font-size: 20px; }
  .family__sub { margin-top: 0; }
  .family__close { width: 44px; height: 44px; }
  .family__body { padding: 12px 16px 24px; }
  .family__link { padding: 10px 0; }
  .family__list { gap: 6px; }
  .family__list--nested { margin: 6px 0 0 12px; }
  .family__group { margin-left: 12px; }
  .family__hint--group { margin-left: 26px; }
  .family__pill { min-height: 44px; }
  .family__foot { padding: 12px 16px calc(16px + env(safe-area-inset-bottom)); border-top: 1px solid var(--line); }
  .family__adds { margin-top: 0; }
  .family__actions { flex-wrap: nowrap; }
  .family__main { flex: 1; min-width: 0; }
}
</style>
