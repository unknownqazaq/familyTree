<template>
  <div ref="root" class="tree-fab" @keydown.esc="close(true)">
    <ul v-if="open" :id="listId" class="tree-fab__actions">
      <li>
        <button type="button" class="tree-fab__action" @click="pick('search')">
          <span class="tree-fab__label">{{ t('nav.search') }}</span>
          <span class="tree-fab__icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </span>
        </button>
      </li>
      <li v-if="hasSelection">
        <button type="button" class="tree-fab__action" @click="pick('share')">
          <span class="tree-fab__label">{{ t('tree.fab.share') }}</span>
          <span class="tree-fab__icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M10 14a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1 1" />
              <path d="M14 10a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1-1" />
            </svg>
          </span>
        </button>
      </li>
      <li v-if="hasSelection">
        <button type="button" class="tree-fab__action" @click="pick('center')">
          <span class="tree-fab__label">{{ t('tree.fab.center') }}</span>
          <span class="tree-fab__icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <circle cx="12" cy="12" r="3" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
            </svg>
          </span>
        </button>
      </li>
      <li v-if="canCollapse">
        <button type="button" class="tree-fab__action" @click="pick('collapse')">
          <span class="tree-fab__label">{{ t('tree.fab.collapse') }}</span>
          <span class="tree-fab__icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M8 4l4 4 4-4M8 20l4-4 4 4M4 12h16" />
            </svg>
          </span>
        </button>
      </li>
    </ul>

    <button
      ref="toggleBtn"
      type="button"
      class="tree-fab__toggle"
      :aria-label="t('tree.fab.open')"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="listId"
      @click="open ? close(false) : show()"
    >
      <svg v-if="!open" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" aria-hidden="true">
        <line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" />
      </svg>
      <svg v-else width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" aria-hidden="true">
        <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
      </svg>
    </button>
  </div>
</template>

<script setup>
/**
 * Floating action button: a speed-dial with labelled actions.
 * Without a selection «Search» is offered, and «Collapse all» while there are
 * open branches besides the selection's line.
 */
import { nextTick, onBeforeUnmount, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps({
  hasSelection: { type: Boolean, default: false },
  /** Some branch outside the line to the selection is open. */
  canCollapse: { type: Boolean, default: false },
})

const emit = defineEmits(['search', 'share', 'center', 'collapse'])
const { t } = useI18n()

const listId = `tree-fab-${useId()}`
const open = ref(false)
const root = ref(null)
const toggleBtn = ref(null)

function onDocumentPointerDown(e) {
  if (!root.value?.contains(e.target)) close(false)
}

async function show() {
  open.value = true
  document.addEventListener('pointerdown', onDocumentPointerDown)
  await nextTick()
  root.value?.querySelector('.tree-fab__action')?.focus()
}

function close(returnFocus) {
  if (!open.value) return
  open.value = false
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  if (returnFocus) toggleBtn.value?.focus()
}

// Focus goes back to the toggle before the action runs, so an overlay opened
// by it (search) returns focus to a button that still exists.
function pick(action) {
  close(true)
  emit(action)
}

onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerDown))
</script>

<style scoped>
.tree-fab {
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12px;
}

.tree-fab__toggle {
  width: 56px;
  height: 56px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: var(--fab);
  color: var(--text);
  box-shadow: var(--shadow-2);
  cursor: pointer;
  transition: filter 0.15s;
}
/* The icon stays dark on the orange FAB in both themes (≥ 5:1). */
:global([data-theme='dark']) .tree-fab__toggle {
  color: var(--bg);
}
.tree-fab__toggle:hover {
  filter: brightness(1.06);
}

.tree-fab__actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  list-style: none;
}

.tree-fab__action {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 0;
  background: transparent;
  border: none;
  cursor: pointer;
  font: 500 14px var(--font);
  color: var(--text);
}
.tree-fab__label {
  padding: 4px 10px;
  background: var(--fab-label-bg);
  color: var(--fab-label-text);
  border-radius: 8px;
  font-size: 13px;
  white-space: nowrap;
}
.tree-fab__icon {
  width: 44px;
  height: 44px;
  margin-right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--fab-item-bg);
  box-shadow: var(--shadow-1);
  color: var(--fab-item-text);
}
.tree-fab__action:hover .tree-fab__icon,
.tree-fab__action:focus-visible .tree-fab__icon {
  filter: brightness(1.12);
}

@media (prefers-reduced-motion: reduce) {
  .tree-fab__toggle {
    transition: none;
  }
}
</style>
