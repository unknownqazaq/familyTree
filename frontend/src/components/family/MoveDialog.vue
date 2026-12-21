<template>
  <Teleport to="body">
    <div class="move">
      <div class="move__scrim" @click="cancel"></div>
      <section ref="panel" class="move__panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" @keydown.esc="onEsc">
        <h2 :id="titleId" class="move__title">{{ title }}</h2>

        <fieldset v-if="options.length" class="move__options">
          <legend>{{ t('family.moveWithin') }}</legend>
          <button
            v-for="o in options"
            :key="o.key"
            type="button"
            :class="['move__option', { 'is-on': picked?.key === o.key }]"
            :aria-pressed="picked?.key === o.key ? 'true' : 'false'"
            :disabled="busy"
            @click="pick(o)"
          >{{ o.name }}</button>
        </fieldset>

        <p class="move__hint">{{ hint }}</p>
        <!-- While busy the choice is on its way: the search may not change it. -->
        <PersonPicker v-model="query" :label="hint" :disabled="busy" @select="pick" />
        <div v-if="picked?.id" class="move__picked">
          <p class="move__hint">{{ t('family.moveChosen') }}</p>
          <SearchResultCard :person="picked" compact />
        </div>

        <p v-if="error" class="move__error" role="alert">{{ error }}</p>
        <div class="move__actions">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="cancel">{{ t('common.cancel') }}</button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="!picked || busy"
            :aria-busy="busy ? 'true' : undefined"
            @click="emit('confirm', picked)"
          >{{ confirmLabel }}</button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup>
/**
 * «Перенести к…»: find the new father, or take somebody of this family. Emits
 * `confirm` with the person found or the option `{ key, name }`.
 */
import { onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useModalKeys } from '../../composables/useModalKeys'
import PersonPicker from '../search/PersonPicker.vue'
import SearchResultCard from '../search/SearchResultCard.vue'

const props = defineProps({
  title: { type: String, required: true },
  hint: { type: String, required: true },
  confirmLabel: { type: String, required: true },
  /** @type {{ key: string, name: string }[]} people of this family to offer at once */
  options: { type: Array, default: () => [] },
  error: { type: String, default: '' },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['confirm', 'cancel', 'pick'])
const { t } = useI18n()

const titleId = `move-${useId()}`
const panel = ref(null)
const query = ref('')
const picked = ref(null)

function pick(person) {
  picked.value = person
  emit('pick')
}
// The name in the field no longer is the one chosen; typing after a choice of
// this family means somebody else is being looked for.
watch(query, (text) => {
  if (picked.value && text !== picked.value.name) picked.value = null
})

function cancel() {
  if (!props.busy) emit('cancel')
}
/** The list of the picker has taken this Esc for itself. */
function onEsc(e) {
  if (e.defaultPrevented) e.stopPropagation()
}

useModalKeys(panel, () => true, cancel)
onMounted(() => panel.value?.querySelector('input')?.focus())
</script>

<style scoped>
.move {
  position: fixed;
  inset: 0;
  z-index: 250;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: 12vh 16px 24px;
}
.move__scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45); }
.move__panel {
  position: relative;
  width: min(460px, 100%);
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-2);
}
.move__title { font-size: 18px; overflow-wrap: anywhere; }
.move__hint, .move__options legend { font-size: 13px; color: var(--text-2); }
.move__options { display: flex; flex-wrap: wrap; gap: 8px; border: 0; }
.move__options legend { margin-bottom: 6px; }
.move__option {
  min-height: 40px;
  padding: 6px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-field);
  background: var(--bg);
  color: var(--text);
  font: 500 14px var(--font);
  cursor: pointer;
}
.move__option:hover { background: var(--bg-2); }
.move__option.is-on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.move__picked { border: 1px solid var(--line); border-radius: var(--radius-field); padding: 8px 0 4px; }
.move__picked .move__hint { padding: 0 12px; }
.move__error { font-size: 14px; color: var(--danger); }
.move__actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
@media (max-width: 640px) {
  .move { padding-top: 24px; }
  .move__option, .move__actions .btn { min-height: 44px; }
  .move__panel :deep(input) { min-height: 44px; font-size: 16px; } /* no iOS zoom on focus */
}
</style>
