<template>
  <Teleport to="body">
    <div v-if="open" class="confirm-root" @keydown.esc.stop.prevent="cancel">
      <div class="confirm-scrim" @click="cancel"></div>
      <div
        ref="panel"
        class="confirm-panel"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-describedby="messageId"
        @keydown.tab="trapFocus"
      >
        <h2 :id="titleId" class="confirm-title">{{ title }}</h2>
        <p :id="messageId" class="confirm-message">{{ message }}</p>
        <slot />
        <div class="confirm-actions">
          <button ref="cancelBtn" type="button" class="btn btn-ghost" :disabled="busy" @click="cancel">
            {{ t('common.cancel') }}
          </button>
          <button
            v-if="confirmable"
            type="button"
            class="btn"
            :class="danger ? 'btn-danger' : 'btn-primary'"
            :disabled="busy"
            :aria-busy="busy ? 'true' : undefined"
            @click="emit('confirm')"
          >
            {{ confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
/**
 * Modal confirmation dialog. Focus starts on «Cancel» (the safe choice), Esc and
 * the scrim cancel, Tab is trapped. Extra content (e.g. an error) goes in the
 * default slot.
 */
import { nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  message: { type: String, default: '' },
  confirmLabel: { type: String, required: true },
  danger: { type: Boolean, default: false },
  /** Confirm in progress: both buttons disabled, Esc / scrim ignored. */
  busy: { type: Boolean, default: false },
  /** False: there is nothing to confirm any more, only «Cancel» is left. */
  confirmable: { type: Boolean, default: true },
})

const emit = defineEmits(['confirm', 'cancel'])
const { t } = useI18n()

const id = `confirm-${useId()}`
const titleId = `${id}-title`
const messageId = `${id}-message`

const panel = ref(null)
const cancelBtn = ref(null)
let opener = null

function cancel() {
  if (props.busy) return
  emit('cancel')
}

function trapFocus(e) {
  const els = [...panel.value.querySelectorAll('button:not([disabled]), a[href], input, select, textarea')]
  if (!els.length) {
    e.preventDefault()
    return
  }
  const first = els[0]
  const last = els[els.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

// While busy the focused confirm button is disabled and drops focus to <body>,
// letting Esc/Tab escape the modal; take focus back when busy ends.
watch(
  () => props.busy,
  async (busy) => {
    if (busy || !props.open) return
    await nextTick()
    if (!panel.value?.contains(document.activeElement)) cancelBtn.value?.focus()
  },
)

watch(
  () => props.open,
  async (open) => {
    if (open) {
      opener = document.activeElement
      await nextTick()
      cancelBtn.value?.focus()
    } else {
      const el = opener
      opener = null
      if (el && el.isConnected) el.focus()
    }
  },
  { immediate: true },
)
</script>

<style scoped>
.confirm-root {
  position: fixed;
  inset: 0;
  z-index: 400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.confirm-scrim {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45); /* full-screen, also over the header (SearchOverlay dims below it with --scrim) */
}
.confirm-panel {
  position: relative;
  width: min(420px, 100%);
  padding: 20px;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-2);
}
.confirm-title {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 8px;
}
.confirm-message {
  font-size: 15px;
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}
</style>
