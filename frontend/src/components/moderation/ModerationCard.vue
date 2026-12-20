<template>
  <article class="card mod-card" :aria-labelledby="titleId" :aria-busy="busy ? 'true' : undefined">
    <header>
      <div class="mod-card__title">
        <h2 :id="titleId" ref="heading" class="mod-card__name" tabindex="-1">{{ displayName(item) }}</h2>
        <span class="badge mod-card__role">{{ t(roleKey(item)) }}</span>
      </div>
      <p v-if="meta" class="mod-card__meta">{{ meta }}</p>
      <p v-if="path" class="mod-card__path">{{ path }}</p>
    </header>

    <ul v-if="warnings.length" class="mod-card__warnings">
      <li v-for="w in warnings" :key="w">{{ w }}</li>
    </ul>

    <slot />

    <p v-if="byline" class="mod-card__by">{{ byline }}</p>
    <p v-if="error" class="error-msg" role="alert">{{ error }}</p>

    <DecisionNote v-if="asking && canRefuse" :confirm-label="refuseLabel" :danger="!approveDanger" :busy="busy" @confirm="(note) => emit('refuse', note)" @cancel="cancel" />
    <div v-else class="mod-card__actions">
      <button type="button" :class="['btn', approveDanger ? 'btn-danger' : 'btn-primary']" :disabled="busy || !canApprove" @click="emit('approve')">{{ approveLabel }}</button>
      <button ref="refuseBtn" type="button" :class="['btn btn-ghost', { 'mod-card__refuse': !approveDanger }]" :disabled="busy || !canRefuse" @click="asking = true">
        {{ refuseLabel }}
      </button>
      <span class="mod-card__links">
        <router-link :to="`/person/${item.id}/edit`">{{ t('common.edit') }}</router-link>
        <router-link :to="`/tree/${item.id}`">{{ t('moderation.showInTree') }}</router-link>
      </span>
    </div>
  </article>
</template>

<script setup>
/** The frame shared by a new record and an edit: who it is, warnings, decision. */
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { displayName } from '../../utils/lineage'
import { ancestorPath, personMeta } from '../../utils/personMeta'
import { roleKey } from '../../utils/moderation'
import DecisionNote from './DecisionNote.vue'

const props = defineProps({
  item: { type: Object, required: true },
  warnings: { type: Array, default: () => [] },
  byline: { type: String, default: '' },
  approveLabel: { type: String, required: true },
  refuseLabel: { type: String, required: true },
  canApprove: { type: Boolean, default: true },
  canRefuse: { type: Boolean, default: true },
  /** Approving destroys something; refusing then does not. */
  approveDanger: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['approve', 'refuse'])
const { t } = useI18n()

const titleId = `mod-${useId()}`
const asking = ref(false)
const refuseBtn = ref(null)
const heading = ref(null)
const meta = computed(() => [
  props.item.mother && t('moderation.mother', { name: displayName(props.item.mother) }),
  personMeta(t, props.item),
].filter(Boolean).join(' · '))
const path = computed(() => ancestorPath(props.item.path))

// A disabled button drops the focus: after a failure bring it back to the card.
watch(() => props.error, async (error) => {
  if (!error) return
  await nextTick()
  if (document.activeElement === document.body) heading.value?.focus()
})

async function cancel() {
  asking.value = false
  await nextTick()
  refuseBtn.value?.focus()
}
</script>

<style scoped>
.mod-card { display: flex; flex-direction: column; gap: 14px; margin-bottom: 0; }
.mod-card p { margin: 0; }
.mod-card__title { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.mod-card__name { margin: 0; font-size: 20px; overflow-wrap: anywhere; outline: none; }
.mod-card__meta { margin-top: 4px !important; font-size: 14px; color: var(--text-2); }
.mod-card__path { margin-top: 4px !important; font-size: 13px; line-height: 1.5; color: var(--text-3); overflow-wrap: anywhere; }
.mod-card__warnings {
  margin: 0; padding: 10px 14px;
  display: flex; flex-direction: column; gap: 6px;
  list-style: none;
  border-radius: var(--radius-field);
  background: var(--warn-bg); color: var(--warn-text);
  font-size: 14px;
}
.mod-card__by { font-size: 13px; color: var(--text-3); }
.mod-card__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.mod-card__refuse:not(:disabled) { color: var(--danger); }
.mod-card__links { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-left: auto; font-size: 14px; }
.mod-card__links a { padding: 8px 0; }
@media (max-width: 640px) {
  .mod-card__actions .btn { flex: 1 1 140px; }
  .mod-card__links { width: 100%; margin-left: 0; }
}
</style>
