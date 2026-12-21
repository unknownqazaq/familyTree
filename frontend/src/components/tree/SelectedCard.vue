<template>
  <section
    ref="root"
    class="selected-card"
    :class="{ 'selected-card--load-error': person && loadError, 'selected-card--menu': menuOpen }"
    :aria-busy="loading ? 'true' : undefined"
  >
    <div v-if="loading" class="selected-card__progress" role="progressbar" :aria-label="t('tree.loading')">
      <span class="selected-card__progress-bar"></span>
    </div>

    <p v-if="error" class="selected-card__error" role="alert">{{ error }}</p>

    <template v-else-if="person">
      <div class="selected-card__head" :class="{ 'selected-card__head--phone': isPhone }">
        <h2 class="selected-card__name" :title="person.name">{{ person.name }}</h2>
        <p v-if="isPhone" class="selected-card__sub">
          <span v-if="wife" class="selected-card__badge">{{ t('tree.branchMother') }}</span>
          <span v-if="mark" :class="['selected-card__mark', `selected-card__mark--${mark}`]">{{ t(`tree.badge.${mark}`) }}</span>
          {{ sub }}
        </p>
        <div v-if="(canEdit || canDelete || canAdd) && !loading" ref="moreRoot" class="selected-card__more" @keydown.esc="closeMenu(true)">
          <button
            ref="moreBtn"
            type="button"
            class="selected-card__more-btn"
            :aria-label="t('tree.actions.more')"
            :aria-expanded="menuOpen ? 'true' : 'false'"
            :aria-controls="menuId"
            @click="menuOpen ? closeMenu(false) : openMenu()"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
            </svg>
          </button>
          <ul v-if="menuOpen" :id="menuId" class="selected-card__menu">
            <li v-if="canEdit">
              <router-link :to="`/person/${person.id}/edit`" class="selected-card__menu-item">
                {{ t('tree.actions.edit') }}
              </router-link>
            </li>
            <!-- The menu is gone when the panel opens: the focus waits on «⋯». -->
            <li v-if="canAdd && isPhone">
              <router-link :to="familyLink" class="selected-card__menu-item" @click="closeMenu(true)">
                {{ t('tree.editDescendants') }}
              </router-link>
            </li>
            <li v-if="canAdd">
              <router-link :to="`${familyLink}?add=1`" class="selected-card__menu-item" @click="closeMenu(true)">
                {{ t('tree.actions.addChild') }}
              </router-link>
            </li>
            <li v-if="canDelete">
              <button type="button" class="selected-card__menu-item selected-card__menu-item--danger" @click="onDelete">
                {{ t('tree.actions.delete') }}
              </button>
            </li>
          </ul>
        </div>
      </div>

      <p v-if="!isPhone" class="selected-card__meta">
        <span v-if="wife" class="selected-card__badge">{{ t('tree.branchMother') }}</span>
        <span v-if="mark" :class="['selected-card__mark', `selected-card__mark--${mark}`]">{{ t(`tree.badge.${mark}`) }}</span>
        {{ meta }}
      </p>
      <p v-if="!isPhone && counts" class="selected-card__counts">{{ counts }}</p>
      <div v-if="loadError" class="selected-card__load-error" role="alert">
        <span>{{ loadError }}</span>
        <button type="button" class="selected-card__retry" @click="emit('retry')">{{ t('tree.retry') }}</button>
      </div>

      <div class="selected-card__actions">
        <router-link :to="`/person/${person.id}`" class="btn btn-primary">{{ t('tree.actions.profile') }}</router-link>
        <template v-if="isPhone">
          <router-link :to="`/person/${person.id}#children`" class="btn btn-ghost" @click="emit('descendants')">
            {{ t('tree.descendantsShort') }}
          </router-link>
          <button type="button" class="btn btn-ghost selected-card__share" :aria-label="t('tree.fab.share')" @click="emit('share')">↗</button>
        </template>
        <router-link v-else-if="canAdd" :to="familyLink" class="btn btn-ghost">
          {{ t('tree.editDescendants') }}
        </router-link>
      </div>
    </template>

    <!-- Nobody to show yet: the shape of the card, not an empty white sheet. -->
    <div v-else-if="loading" class="selected-card__skeleton" aria-hidden="true">
      <span class="selected-card__skeleton-name"></span>
      <span class="selected-card__skeleton-sub"></span>
      <div class="selected-card__skeleton-actions"><span></span><span></span></div>
    </div>

    <div v-if="loadError && !(person && !error)" class="selected-card__load-error" role="alert">
      <span>{{ loadError }}</span>
      <button type="button" class="selected-card__retry" @click="emit('retry')">{{ t('tree.retry') }}</button>
    </div>
  </section>
</template>

<script setup>
/**
 * Card of the selected person: top-right on desktop, a bottom sheet
 * (--sheet-h = SHEET_H high) on phones. `error` replaces the person (not
 * found); `loadError` is shown next to it with a «Retry» button (emits retry).
 */
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isWife } from '../../utils/lineage.js'
import { visibilityBadge } from '../../utils/permissions.js'

const props = defineProps({
  /** The selected record; a wife (branch mother) gets a badge instead of a generation. */
  person: { type: Object, default: null },
  /** Generation number (depth + 1); 0 = none (e.g. a wife). */
  generation: { type: Number, default: 0 },
  /** Loaded children count, or null when not known yet. */
  childCount: { type: Number, default: null },
  /** Visible descendants (without wives), or null while unknown: the second half of the counts line is then left out. */
  descendantCount: { type: Number, default: null },
  /** Alternative name: «также …» next to the generation (phone: before the children count). */
  altName: { type: String, default: null },
  canEdit: { type: Boolean, default: false },
  canDelete: { type: Boolean, default: false },
  /** Any signed-in user: the ways into the family panel. */
  canAdd: { type: Boolean, default: false },
  error: { type: String, default: null },
  /** Selection still loading: shows a thin progress bar and hides «⋯». */
  loading: { type: Boolean, default: false },
  /** Part of the tree failed to load (e.g. children): message + «Retry». */
  loadError: { type: String, default: null },
})

const emit = defineEmits(['delete', 'retry', 'descendants', 'share'])
const { t } = useI18n()

const menuId = `selected-card-menu-${useId()}`
const menuOpen = ref(false)
const moreRoot = ref(null)
const moreBtn = ref(null)
const root = ref(null)

/** «⋯», or without it the first button of the card. */
defineExpose({ focus: () => (moreBtn.value ?? root.value?.querySelector('.selected-card__actions a'))?.focus() })

const wife = computed(() => isWife(props.person))
/** «на проверке» / «отклонено» / «личное», as on the pill. */
const mark = computed(() => visibilityBadge(props.person))
const familyLink = computed(() => `/tree/${props.person.id}/family`)

const alt = computed(() => props.altName?.trim() || null)
const childrenText = computed(() => (props.childCount != null ? t('tree.childrenN', props.childCount) : ''))

/** «также Шаңия · 12 колено»: parts joined by « · », a wife has the badge instead of a generation. */
const meta = computed(() => {
  const parts = []
  if (alt.value) parts.push(t('tree.alsoKnown', { name: alt.value }))
  if (props.generation > 0) parts.push(t('tree.generation', { n: props.generation }))
  return parts.join(' · ')
})

/** «14 детей · 53 потомка»; the second half only when the descendants are known. */
const counts = computed(() => {
  const parts = []
  if (childrenText.value) parts.push(childrenText.value)
  if (props.descendantCount != null) parts.push(t('tree.descendantsN', props.descendantCount))
  return parts.join(' · ')
})

/** Phone sheet second line: «Шаңия · 14 детей». */
const sub = computed(() => [alt.value, childrenText.value].filter(Boolean).join(' · '))

// Same breakpoint as the CSS below: the phone sheet has other content.
const PHONE_QUERY = '(max-width: 640px)'
const phoneMql = typeof window === 'undefined' ? null : (window.matchMedia?.(PHONE_QUERY) ?? null)
const isPhone = ref(typeof window !== 'undefined' && window.innerWidth <= 640)
const onPhoneChange = (e) => {
  isPhone.value = e.matches
}
onMounted(() => phoneMql?.addEventListener?.('change', onPhoneChange))

function onDocumentPointerDown(e) {
  if (!moreRoot.value?.contains(e.target)) closeMenu(false)
}

function openMenu() {
  menuOpen.value = true
  document.addEventListener('pointerdown', onDocumentPointerDown)
}

function closeMenu(returnFocus) {
  if (!menuOpen.value) return
  menuOpen.value = false
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  if (returnFocus) moreBtn.value?.focus()
}

// Focus is on «⋯» before the confirm dialog opens, so it returns there on cancel.
function onDelete() {
  closeMenu(true)
  emit('delete')
}

// A different person (or none), or the next selection starting to load, closes the menu.
watch(
  () => props.person?.id,
  () => closeMenu(false),
)
watch(
  () => props.loading,
  (loading) => {
    if (loading) closeMenu(false)
  },
)

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  phoneMql?.removeEventListener?.('change', onPhoneChange)
})
</script>

<style scoped>
.selected-card {
  position: absolute;
  top: 20px;
  right: 24px;
  z-index: 20;
  width: 210px;
  padding: 16px;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
}

/* An open menu goes over the FAB (30): on the phone it opens upwards, next to it. */
.selected-card--menu {
  z-index: 35;
}

.selected-card__progress {
  position: absolute;
  top: 0;
  /* inset by the corner radius so the bar stays inside the rounded card */
  left: var(--radius-card);
  right: var(--radius-card);
  height: 3px;
  overflow: hidden;
  border-radius: 0 0 3px 3px;
  background: var(--bg-2);
}
.selected-card__progress-bar {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 40%;
  background: var(--accent);
  animation: selected-card-progress 1.1s ease-in-out infinite;
}
.selected-card__skeleton {
  display: flex;
  flex-direction: column;
  /* on the phone as high as the loaded card (87px inside the padding): no jump when it arrives */
  gap: 6px;
}
.selected-card__skeleton span {
  display: block;
  border-radius: 7px;
  background: var(--bg-2);
  animation: selected-card-pulse 1.2s ease-in-out infinite alternate;
}
.selected-card__skeleton-name { height: 20px; width: 45%; }
.selected-card__skeleton-sub { height: 11px; width: 65%; }
/* the buttons as the card lays them out: a column here, a row on the phone */
.selected-card__skeleton-actions { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.selected-card__skeleton-actions span { height: 38px; border-radius: var(--radius-field); }
@keyframes selected-card-pulse {
  from { opacity: 1; }
  to { opacity: 0.45; }
}

@keyframes selected-card-progress {
  from { left: -40%; }
  to { left: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .selected-card__progress-bar { animation: none; left: 0; width: 100%; opacity: 0.6; }
  .selected-card__skeleton span { animation: none; }
}

.selected-card__error {
  font-size: 15px;
  color: var(--text-2);
  min-height: 24px;
}

.selected-card__head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.selected-card__name {
  flex: 1;
  min-width: 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.selected-card__more {
  position: relative;
  flex-shrink: 0;
  margin: -6px -6px 0 0;
}
.selected-card__more-btn {
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  border-radius: var(--radius-field);
  color: var(--text-2);
  cursor: pointer;
}
.selected-card__more-btn:hover,
.selected-card__more-btn[aria-expanded='true'] {
  background: var(--bg-2);
  color: var(--text);
}

.selected-card__menu {
  position: absolute;
  top: 40px;
  right: 0;
  z-index: 1;
  min-width: 160px;
  padding: 4px;
  list-style: none;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-2);
}
.selected-card__menu-item {
  display: block;
  width: 100%;
  padding: 8px 12px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text);
  font: 500 14px var(--font);
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}
.selected-card__menu-item:hover {
  background: var(--bg-2);
  color: var(--text);
}
.selected-card__menu-item--danger,
.selected-card__menu-item--danger:hover {
  color: var(--danger);
}

.selected-card__mark {
  display: inline-block;
  margin-right: 6px;
  padding: 0 7px;
  border: 1px solid currentColor;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  vertical-align: 1px;
}
.selected-card__mark--pending { color: var(--warn); }
.selected-card__mark--rejected { color: var(--danger); }
.selected-card__mark--private { color: var(--text-2); }

.selected-card__meta {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-2);
}

.selected-card__counts {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-2);
}
.selected-card__sub {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.selected-card__head--phone {
  align-items: baseline;
}
.selected-card__head--phone .selected-card__name {
  flex: 0 1 auto;
  font-size: 20px;
}
.selected-card__head--phone .selected-card__more {
  margin-left: auto;
  align-self: flex-start;
}

.selected-card__badge {
  display: inline-block;
  margin-right: 6px;
  padding: 1px 8px;
  border: 1px dashed var(--node-path-border);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  vertical-align: 1px;
}

.selected-card__load-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-top: 4px;
  font-size: 14px;
  color: var(--danger);
}
.selected-card__retry {
  padding: 2px 8px;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--accent);
  font: 500 14px var(--font);
  cursor: pointer;
}
.selected-card__retry:hover {
  background: var(--bg-2);
  color: var(--accent-hover);
}

.selected-card__actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}
.selected-card__actions .btn {
  width: 100%;
  min-height: 38px;
  padding: 6px 14px;
  font-size: 14px;
}

/* Phone: bottom sheet as high as its content, at least SHEET_H (utils/treeNav.js); TreePage measures it */
@media (max-width: 640px) {
  .selected-card {
    top: auto;
    left: 0;
    right: 0;
    bottom: 0;
    width: auto;
    min-height: 116px;
    box-sizing: border-box;
    padding: 16px 16px 12px;
    border-width: 1px 0 0;
    border-radius: var(--radius-card) var(--radius-card) 0 0;
    box-shadow: var(--shadow-2);
  }
  .selected-card__actions {
    flex-direction: row;
    margin-top: 12px;
  }
  .selected-card__skeleton-actions { flex-direction: row; margin-top: 0; }
  .selected-card__skeleton-actions span { height: 44px; flex: 1; }
  .selected-card__actions .btn {
    width: auto;
    flex: 1;
    min-height: 44px;
  }
  /* the sheet is low: the menu opens upwards, with targets of 44px */
  .selected-card__more-btn {
    width: 44px;
    height: 44px;
  }
  .selected-card__menu {
    top: auto;
    bottom: 48px;
  }
  .selected-card__menu-item {
    min-height: 44px;
    display: flex;
    align-items: center;
  }
  .selected-card__actions .selected-card__share {
    flex: 0 0 46px;
    padding: 6px 0;
    font-size: 18px;
  }
  .selected-card__name {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
}
</style>
