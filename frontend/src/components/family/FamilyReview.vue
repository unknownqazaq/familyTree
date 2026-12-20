<template>
  <div class="review">
    <section v-for="part in parts" :key="part.title" class="review__part">
      <h3 class="review__title">{{ part.title }} · {{ part.lines.length }}</h3>
      <ul class="review__list">
        <li v-for="line in part.lines" :key="`${line.action}-${line.key}`"><ChangeLine :line="line" /></li>
      </ul>
    </section>
    <p v-if="!parts.length" class="review__empty">{{ t('family.nothingLeft') }}</p>

    <div v-if="hasSource" class="review__source">
      <label :for="sourceId">{{ t('family.source') }}</label>
      <input
        :id="sourceId"
        ref="sourceInput"
        :value="source"
        type="text"
        autocomplete="off"
        :readonly="sending"
        :aria-invalid="sourceError ? 'true' : undefined"
        :aria-describedby="sourceError ? `${sourceId}-error` : undefined"
        @input="emit('update:source', $event.target.value)"
      />
      <p v-if="sourceError" :id="`${sourceId}-error`" class="review__error" role="alert">{{ sourceError }}</p>
    </div>
  </div>
</template>

<script setup>
/** The list «было → стало» before it is sent, and where the facts are from. */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import ChangeLine from '../requests/ChangeLine.vue'

const props = defineProps({
  /** Lines with their notes in words: for a moderator, and saved at once. */
  review: { type: Array, required: true },
  direct: { type: Array, required: true },
  hasSource: { type: Boolean, default: false },
  source: { type: String, default: '' },
  sourceError: { type: String, default: '' },
  sending: { type: Boolean, default: false },
})
const emit = defineEmits(['update:source'])
const { t } = useI18n()

const sourceId = `family-source-${useId()}`
const sourceInput = ref(null)

const parts = computed(() =>
  [
    { title: t('family.toModerator'), lines: props.review },
    { title: t('family.atOnce'), lines: props.direct },
  ].filter((part) => part.lines.length),
)

defineExpose({ focusSource: () => sourceInput.value?.focus() })
</script>

<style scoped>
.review { display: flex; flex-direction: column; gap: 16px; }
.review__title { margin-bottom: 10px; font-size: 15px; font-weight: 600; }
.review__list { display: flex; flex-direction: column; gap: 8px; list-style: none; }
.review__empty { color: var(--text-2); font-size: 15px; }
.review__source { display: flex; flex-direction: column; gap: 4px; }
.review__source label { font-size: 14px; color: var(--text-2); }
.review__source input { min-height: 44px; border-color: var(--field-border); }
.review__error { font-size: 13px; color: var(--danger); }
@media (max-width: 640px) {
  .review__source input { font-size: 16px; } /* no iOS zoom on focus */
}
</style>
