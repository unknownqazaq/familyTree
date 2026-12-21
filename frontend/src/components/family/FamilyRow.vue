<template>
  <div :class="['row', `row--${tone}`, { 'row--wife': wife, 'row--phone': phone, 'row--deleted': row.deleted }]">
    <div class="row__line">
      <span class="row__num" aria-hidden="true">{{ number }}</span>

      <div :class="['row__name', { 'is-wrong': error }]">
        <input
          ref="nameInput"
          type="text"
          autocomplete="off"
          :value="row.name"
          :readonly="readonly"
          :aria-label="t(wife ? 'family.wifeLabel' : 'family.nameLabel', { n: number })"
          :aria-invalid="error ? 'true' : undefined"
          :aria-describedby="describedBy"
          @input="emit('update:name', $event.target.value)"
          @keydown.enter.prevent="!$event.isComposing && emit('enter')"
        />
        <span v-if="mark" :id="`${uid}-mark`" :class="['row__mark', `row__mark--${markTone}`]">{{ markText }}</span>
        <span v-if="wife" class="row__role">{{ t('family.wife') }}</span>
      </div>

      <button
        v-if="wife && canAdd"
        type="button"
        class="row__add"
        :aria-label="t('family.addChildOf', { name: label })"
        @click="emit('add-child')"
      >{{ t('family.addChildTo') }}</button>
      <div v-else-if="!wife" class="row__gender" role="radiogroup" :aria-label="t('family.gender', { name: label })">
        <label v-for="g in ['m', 'f']" :key="g" :class="['row__sex', `row__sex--${g}`, { 'is-on': row.gender === g }]">
          <input
            type="radio"
            class="sr-only"
            :name="`${uid}-gender`"
            :value="g"
            :checked="row.gender === g"
            :disabled="readonly"
            @change="emit('update:gender', g)"
          />
          {{ t(g === 'f' ? 'family.daughter' : 'family.son') }}
        </label>
      </div>

      <template v-if="!phone">
        <button ref="upBtn" type="button" class="row__btn" :aria-label="t('family.up', { name: label })" :disabled="!canUp" @click="step(-1)">↑</button>
        <button ref="downBtn" type="button" class="row__btn" :aria-label="t('family.down', { name: label })" :disabled="!canDown" @click="step(1)">↓</button>
      </template>

      <div ref="menuRoot" class="row__more" @keydown.esc="onMenuEsc" @focusout="onFocusOut">
        <button
          ref="moreBtn"
          type="button"
          class="row__btn"
          :aria-label="t('family.more', { name: label })"
          :aria-expanded="menuOpen ? 'true' : 'false'"
          :aria-controls="menuId"
          :disabled="!hasMenu"
          @click="menuOpen ? closeMenu() : openMenu()"
        >⋯</button>
        <div v-if="menuOpen" :id="menuId" ref="menu" class="row__menu">
          <p v-if="row.was?.note && row.was.status === 'rejected'" class="row__menu-text">{{ t('family.rejectedWhy', { reason: row.was.note }) }}</p>
          <button v-if="canResubmit" type="button" class="row__item" @click="act('resubmit', !row.resubmit)">
            {{ t(row.resubmit ? 'family.resubmitOff' : 'family.resubmit') }}
          </button>

          <template v-if="phone && !readonly">
            <button ref="upBtn" type="button" class="row__item" :disabled="!canUp" @click="step(-1)">↑ {{ t('profile.moveUp') }}</button>
            <button ref="downBtn" type="button" class="row__item" :disabled="!canDown" @click="step(1)">↓ {{ t('profile.moveDown') }}</button>
          </template>

          <div v-if="!readonly && mothers.length" class="row__group" role="group" :aria-label="t('family.mother')">
            <p class="row__menu-title" aria-hidden="true">{{ t('family.mother') }}</p>
            <button
              v-for="m in mothers"
              :key="m.key"
              type="button"
              class="row__item"
              :aria-pressed="isMother(m) ? 'true' : 'false'"
              @click="act('mother', m.key)"
            ><span class="row__check" aria-hidden="true">{{ isMother(m) ? '✓' : '' }}</span>{{ m.name }}</button>
          </div>

          <button v-if="!readonly" type="button" class="row__item" @click="act('move')">{{ t(wife ? 'family.moveWife' : 'family.move') }}</button>
          <button v-if="!readonly && state === 'moved'" type="button" class="row__item" @click="act('move-back')">{{ t('family.moveBack') }}</button>

          <template v-if="row.id">
            <router-link v-if="!wife" class="row__item" :to="{ name: 'tree-family', params: { id: row.id } }" replace>
              {{ t(row.was.gender === 'f' ? 'family.openHer' : 'family.openHis') }}
            </router-link>
            <router-link class="row__item" :to="{ name: 'person-profile', params: { id: row.id } }">{{ t('family.page') }}</router-link>
            <router-link v-if="staff || row.was.mine" class="row__item" :to="{ name: 'edit-person', params: { id: row.id } }">{{ t('family.edit') }}</router-link>
          </template>

          <label v-else-if="!readonly" class="row__item row__switch">
            <input type="checkbox" role="switch" :checked="row.isPrivate" :disabled="mustHide" :aria-describedby="`${uid}-private`" @change="emit('private', $event.target.checked)" />
            <span>
              {{ t('family.private') }}
              <span :id="`${uid}-private`" class="row__switch-hint">{{ mustHide ? t('family.privateForced') : t('family.privateHint') }}</span>
            </span>
          </label>

          <template v-if="phone">
            <button v-if="row.deleted" type="button" class="row__item" @click="act('restore')">{{ t('family.restoreShort') }}</button>
            <button v-else-if="canDelete" type="button" class="row__item row__item--danger" @click="act('remove')">{{ t('tree.actions.delete') }}</button>
          </template>
        </div>
      </div>

      <template v-if="!phone">
        <!-- One button for both: the focus stays on it. -->
        <button
          type="button"
          :class="['row__btn', { 'row__btn--danger': !row.deleted }]"
          :aria-label="t(row.deleted ? 'family.restore' : 'family.remove', { name: label })"
          :disabled="!row.deleted && !canDelete"
          @click="row.deleted ? emit('restore') : emit('remove')"
        >{{ row.deleted ? '↩' : '×' }}</button>
      </template>
    </div>

    <p v-if="error" :id="`${uid}-error`" class="row__hint row__hint--error" role="alert">{{ error }}</p>
    <div v-if="blocked" :id="`${uid}-blocked`" class="row__blocked">
      <p role="alert">{{ t('family.blocked', blocked) }}</p>
      <div class="row__blocked-actions">
        <button type="button" class="row__pill" @click="emit('move-all')">{{ t('family.moveAll') }}</button>
        <router-link v-if="row.id && !wife" class="row__pill" :to="{ name: 'tree-family', params: { id: row.id } }" replace>
          {{ t(row.was.gender === 'f' ? 'family.openHer' : 'family.openHis') }}
        </router-link>
      </div>
    </div>
    <div v-if="hints.length" :id="`${uid}-hints`">
      <p v-for="h in hints" :key="h.text" :class="['row__hint', { 'row__hint--warn': h.warn }]">
        {{ h.text }}
        <router-link v-if="h.link" :to="{ name: 'moderation' }">{{ h.link }}</router-link>
      </p>
    </div>
  </div>
</template>

<script setup>
/**
 * One person of the family panel: the name, son or daughter, the place in the
 * list, «⋯» and what is to be known about the row. It changes nothing itself.
 */
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  /** A Row of utils/family.js. */
  row: { type: Object, required: true },
  number: { type: Number, required: true },
  /** rowState of the draft. */
  state: { type: String, default: null },
  /** What is said about the namesake; '' when there is none. */
  duplicate: { type: String, default: '' },
  /** Where the row goes when it is moved out of the family. */
  movedTo: { type: String, default: '' },
  error: { type: String, default: '' },
  /** Somebody else has changed the person meanwhile. */
  conflict: { type: Boolean, default: false },
  /** How many people keep this one from being deleted; 0: say nothing. */
  blocked: { type: Number, default: 0 },
  /** @type {{ key: string, name: string }[]} empty when there is no choice */
  mothers: { type: Array, default: () => [] },
  /** The private switch is closed by the rules. */
  mustHide: { type: Boolean, default: false },
  canUp: { type: Boolean, default: false },
  canDown: { type: Boolean, default: false },
  canDelete: { type: Boolean, default: false },
  /** Of a wife: children can be added to her. */
  canAdd: { type: Boolean, default: false },
  staff: { type: Boolean, default: false },
  phone: { type: Boolean, default: false },
})
const emit = defineEmits([
  'update:name', 'update:gender', 'enter', 'step', 'remove', 'restore', 'add-child',
  'mother', 'move', 'move-back', 'move-all', 'private', 'resubmit',
])
const { t } = useI18n()

const uid = `family-row-${useId()}`
const menuId = `${uid}-menu`
const nameInput = ref(null)
const menuRoot = ref(null)
const menu = ref(null)
const moreBtn = ref(null)
const upBtn = ref(null)
const downBtn = ref(null)
const menuOpen = ref(false)

const wife = computed(() => props.row.kind === 'wife')
const readonly = computed(() => props.row.deleted || props.row.locked)
const label = computed(() => props.row.name.trim() || t('family.unnamed'))
const canResubmit = computed(() => !readonly.value && props.row.was?.access === 'public' && props.row.was.status === 'rejected' && props.state === 'rejected')
/** A new row that is deleted has nothing to offer but its return, which has its own button here. */
const hasMenu = computed(() => !!props.row.id || !props.row.deleted || props.phone)

// ─── Marks ───────────────────────────────────────────────────────────────────
/** A namesake matters more than that the row is new; the rest is said below. */
const mark = computed(() => {
  if (props.duplicate && [null, 'new', 'changed'].includes(props.state)) return 'duplicate'
  return props.state === 'rejected' && props.row.resubmit ? 'resubmit' : props.state
})
const TONES = { new: 'add', resubmit: 'add', changed: 'edit', moved: 'edit', duplicate: 'edit', pending: 'edit', deleted: 'delete', rejected: 'delete' }
const markTone = computed(() => TONES[mark.value] ?? 'plain')
const tone = computed(() => (mark.value === 'private' && !props.row.id ? 'add' : mark.value === 'pending' ? 'plain' : markTone.value))
const markText = computed(() => t(`family.mark.${mark.value === 'private' && props.phone ? 'privateShort' : mark.value}`))

const hints = computed(() => {
  const list = []
  if (props.conflict) list.push({ text: t('family.conflictRow'), warn: true })
  // Two old namesakes are only marked: there is nothing the author has just done.
  if (props.duplicate && props.state) list.push({ text: props.duplicate, warn: true })
  if (props.movedTo) list.push({ text: t(wife.value ? 'family.movedToHusband' : 'family.movedTo', { name: props.movedTo }) })
  if (props.row.locked) {
    list.push(props.staff ? { text: t('family.lockedStaff'), link: t('family.lockedLink') } : { text: t('family.lockedUser') })
  }
  return list
})
const describedBy = computed(() =>
  [
    mark.value && `${uid}-mark`,
    props.error && `${uid}-error`,
    props.blocked && `${uid}-blocked`,
    hints.value.length && `${uid}-hints`,
  ].filter(Boolean).join(' ') || undefined,
)

// ─── Menu ────────────────────────────────────────────────────────────────────
const isMother = (m) => !props.row.movedTo && m.key === props.row.parentKey

function onDocumentPointerDown(e) {
  if (!menuRoot.value?.contains(e.target)) closeMenu(false)
}

async function openMenu() {
  menuOpen.value = true
  document.addEventListener('pointerdown', onDocumentPointerDown)
  await nextTick()
  menu.value?.scrollIntoView?.({ block: 'nearest' })
  menu.value?.querySelector('a[href], button:not([disabled]), input:not([disabled])')?.focus()
}

function closeMenu(returnFocus = true) {
  if (!menuOpen.value) return
  menuOpen.value = false
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  if (returnFocus) moreBtn.value?.focus()
}

function onMenuEsc(e) {
  if (!menuOpen.value) return
  e.stopPropagation()
  e.preventDefault()
  closeMenu()
}

/** Tab has left the menu. A row that moves loses the focus to nobody. */
function onFocusOut(e) {
  if (e.relatedTarget && !menuRoot.value?.contains(e.relatedTarget)) closeMenu(false)
}

function act(event, value) {
  closeMenu()
  emit(event, value)
}
onBeforeUnmount(() => closeMenu(false))

/** The row keeps the focus where it goes: on the same arrow, or the other one at the end. */
async function step(by) {
  emit('step', by)
  await nextTick()
  const [same, other] = by < 0 ? [upBtn, downBtn] : [downBtn, upBtn]
  ;(same.value && !same.value.disabled ? same : other).value?.focus()
}

defineExpose({
  focusName: () => nameInput.value?.focus(),
  focusMenu: () => (hasMenu.value ? moreBtn : nameInput).value?.focus(),
  /** Esc anywhere in the panel closes the menu first. */
  closeMenu: () => {
    if (!menuOpen.value) return false
    closeMenu()
    return true
  },
})
</script>

<style scoped>
.row { --h: 36px; }
.row__line { display: flex; align-items: center; gap: 6px; }
.row__num {
  flex: none;
  width: 24px;
  text-align: center;
  font-size: 13px;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.row__name {
  flex: 1;
  min-width: 0;
  height: var(--h);
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg-2);
}
.row__name input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 0 0 12px;
  border: 0;
  background: transparent;
  font-size: 15px;
  outline: none;
  scroll-margin-block: 8px 52px; /* what is said under the row comes into view with it */
}
.row__name:focus-within { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.row__name.is-wrong { border-color: var(--danger); box-shadow: inset 0 0 0 1px var(--danger); }
.row--add .row__name { background: var(--mark-add-bg); border-color: var(--mark-add-line); }
.row--edit .row__name { background: var(--mark-edit-bg); border-color: var(--mark-edit-line); }
.row--delete .row__name { background: var(--mark-delete-bg); border-color: var(--mark-delete-line); }
.row--wife .row__name { border-style: dashed; }
.row--wife.row--plain .row__name { border-color: var(--mother-border); background: var(--bg); }
.row--wife .row__name input { font-weight: 600; }
.row--add .row__name:focus-within, .row--edit .row__name:focus-within, .row--delete .row__name:focus-within,
.row--wife.row--plain .row__name:focus-within { border-color: var(--accent); }

.row__mark {
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  background: var(--mark-plain-badge);
  color: var(--text-2);
}
.row__mark--add { background: var(--mark-add-badge); color: var(--mark-add-text); }
.row__mark--edit { background: var(--mark-edit-badge); color: var(--mark-edit-text); }
.row__mark--delete { background: var(--mark-delete-badge); color: var(--mark-delete-text); }
.row__role { flex: none; padding-right: 4px; font-size: 13px; color: var(--text-2); }

.row__gender {
  flex: none;
  display: flex;
  height: var(--h);
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
}
.row__sex {
  position: relative;
  min-width: 51px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--text-2);
  cursor: pointer;
}
.row__sex--m.is-on { background: var(--accent); color: var(--accent-contrast); font-weight: 600; }
.row__sex--f.is-on { background: var(--daughter); color: var(--daughter-contrast); font-weight: 600; }
.row__sex:has(input:disabled) { cursor: default; }
.row__gender:focus-within:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }

.row__btn {
  flex: none;
  width: 32px;
  height: var(--h);
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  line-height: 1;
  cursor: pointer;
}
.row__btn:hover:not(:disabled), .row__btn[aria-expanded='true'] { background: var(--bg-2); }
.row__btn:disabled { color: var(--text-3); opacity: 0.45; cursor: default; }
.row__btn--danger { color: var(--danger); }
.row__add {
  flex: none;
  width: 104px;
  height: var(--h);
  padding: 0;
  border: 1px dashed var(--accent);
  border-radius: 8px;
  background: var(--bg-2);
  color: var(--accent);
  font: 600 13px var(--font);
  cursor: pointer;
}
.row__add:hover { background: var(--node-branch-bg); color: var(--node-branch-text); }

.row__more { position: relative; flex: none; }
.row__menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 5;
  width: 260px;
  padding: 4px;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-2);
}
.row__item {
  display: block;
  width: 100%;
  padding: 8px 12px;
  background: transparent;
  border: 0;
  border-radius: 6px;
  color: var(--text);
  font: 500 14px/1.4 var(--font);
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.row__item:hover:not(:disabled) { background: var(--bg-2); color: var(--text); }
.row__item:disabled { color: var(--text-3); cursor: default; }
.row__item--danger, .row__item--danger:hover:not(:disabled) { color: var(--danger); }
.row__menu-text { padding: 8px 12px; font-size: 13px; color: var(--mark-delete-text); white-space: pre-line; overflow-wrap: anywhere; }
.row__group { padding-bottom: 4px; margin-bottom: 4px; border-bottom: 1px solid var(--line); }
.row__menu-title { padding: 6px 12px 2px; font-size: 12px; color: var(--text-2); }
.row__check { display: inline-block; width: 18px; color: var(--accent); }
.row__switch { display: flex; align-items: flex-start; gap: 10px; }
.row__switch input { flex: none; width: 18px; height: 18px; margin-top: 1px; padding: 0; accent-color: var(--accent); }
.row__switch-hint { display: block; font-size: 12px; font-weight: 400; color: var(--text-2); }

.row__hint { margin: 4px 0 2px 30px; font-size: 13px; line-height: 1.4; color: var(--text-2); overflow-wrap: anywhere; }
.row__hint a { text-decoration: underline; }
.row__hint--warn { color: var(--mark-edit-text); }
.row__hint--error { color: var(--danger); }
.row__blocked {
  margin: 4px 0 4px 30px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--mark-edit-bg);
  color: var(--mark-edit-text);
  font-size: 13px;
  line-height: 1.4;
}
.row__blocked-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.row__pill {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 4px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font: 500 13px var(--font);
  cursor: pointer;
}
.row__pill:hover { background: var(--bg-2); color: var(--text); }

/* struck, not only red */
.row--deleted .row__name input { text-decoration: line-through; color: var(--mark-delete-text); }

.row--phone { --h: 44px; }
.row--phone .row__num { width: 20px; }
.row--phone .row__name input { font-size: 16px; } /* no iOS zoom on focus */
.row--phone .row__sex { min-width: 46px; padding: 0 6px; }
.row--phone .row__btn { width: 44px; }
.row--phone .row__add { width: 94px; }
.row--phone .row__item, .row--phone .row__pill { min-height: 44px; }
.row--phone .row__item:not(.row__switch) { display: flex; align-items: center; }
.row--phone .row__hint, .row--phone .row__blocked { margin-left: 26px; }
</style>
