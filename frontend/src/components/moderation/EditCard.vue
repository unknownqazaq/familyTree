<template>
  <ModerationCard
    :item="item"
    :warnings="warnings"
    :byline="byline"
    :approve-label="t('moderation.accept')"
    :refuse-label="t('moderation.revert')"
    :can-refuse="!item.revert_blocked"
    :busy="busy"
    :error="error"
    @approve="emit('approve')"
    @refuse="(note) => emit('refuse', note)"
  >
    <dl class="diff">
      <div v-for="row in rows" :key="row.field" class="diff__row">
        <dt>{{ row.label }}</dt>
        <dd class="diff__old">
          <span class="diff__tag">{{ t('moderation.was') }}</span>
          <span v-if="!row.before" class="diff__none">{{ t('moderation.empty_value') }}</span>
          <span v-else-if="row.diff">{{ row.diff.head }}<del v-if="row.diff.before">{{ row.diff.before }}</del>{{ row.diff.tail }}</span>
          <span v-else>{{ row.before }}</span>
        </dd>
        <dd class="diff__new">
          <span class="diff__tag">{{ t('moderation.now') }}</span>
          <span v-if="!row.after" class="diff__none">{{ t('moderation.empty_value') }}</span>
          <span v-else-if="row.diff">{{ row.diff.head }}<ins v-if="row.diff.after">{{ row.diff.after }}</ins>{{ row.diff.tail }}</span>
          <span v-else>{{ row.after }}</span>
        </dd>
      </div>
    </dl>
  </ModerationCard>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { editRows, longDate, splitDiff, userLabel } from '../../utils/moderation'
import ModerationCard from './ModerationCard.vue'

const props = defineProps({
  item: { type: Object, required: true },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['approve', 'refuse'])
const { t, locale } = useI18n()

const rows = computed(() => editRows(t, props.item).map((row) => ({
  ...row,
  diff: row.text && row.before && row.after ? splitDiff(row.before, row.after) : null,
})))

const BLOCKED = {
  parent_deleted: 'moderation.blocked.parent_deleted',
  cycle: 'moderation.blocked.cycle',
  invalid: 'moderation.blocked.invalid',
}
const warnings = computed(() => {
  const why = props.item.revert_blocked
  return why ? [t(BLOCKED[why] || BLOCKED.invalid)] : []
})

const byline = computed(() => {
  const who = userLabel(t, props.item.editor)
  return [who && t('moderation.editedBy', { name: who }), longDate(props.item.edited_at, locale.value)].filter(Boolean).join(' · ')
})
</script>

<style scoped>
.diff { margin: 0; display: flex; flex-direction: column; gap: 14px; font-size: 14px; }
.diff__row { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; }
.diff dt { grid-column: 1 / -1; font-size: 12px; color: var(--text-3); }
.diff dd {
  margin: 0; padding: 8px 12px; min-width: 0;
  border: 1px solid var(--line); border-radius: var(--radius-field);
  white-space: pre-line; overflow-wrap: anywhere;
}
.diff__new { background: var(--bg-2); }
.diff__tag { display: block; font-size: 11px; color: var(--text-3); }
.diff__none { color: var(--text-3); }
.diff del { color: var(--danger); }
.diff ins { font-weight: 700; color: var(--accent); text-decoration: underline; }
@media (max-width: 640px) { .diff__row { grid-template-columns: 1fr; } }
</style>
