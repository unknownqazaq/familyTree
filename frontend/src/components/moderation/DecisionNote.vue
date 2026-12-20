<template>
  <form class="decision" @submit.prevent="emit('confirm', note.trim())" @keydown.esc.stop="!busy && emit('cancel')">
    <label :for="id" class="decision__label">{{ t('moderation.reason') }}</label>
    <textarea :id="id" ref="field" v-model="note" rows="2" maxlength="500" :placeholder="t('moderation.reasonHint')" />
    <div class="decision__actions">
      <button type="submit" :class="['btn', danger ? 'btn-danger' : 'btn-primary']" :disabled="busy">{{ confirmLabel }}</button>
      <button type="button" class="btn btn-ghost" :disabled="busy" @click="emit('cancel')">{{ t('common.cancel') }}</button>
    </div>
  </form>
</template>

<script setup>
/** The optional reason the author will see, asked before a refusal. */
import { onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps({
  confirmLabel: { type: String, required: true },
  danger: { type: Boolean, default: true },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['confirm', 'cancel'])
const { t } = useI18n()

const id = `reason-${useId()}`
const note = ref('')
const field = ref(null)
onMounted(() => field.value?.focus())
</script>

<style scoped>
.decision { display: flex; flex-direction: column; gap: 8px; }
.decision__label { font-size: 13px; font-weight: 500; color: var(--text-2); }
.decision__actions { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
