<template>
  <ModerationCard
    :item="item"
    :warnings="warnings"
    :byline="byline"
    :approve-label="t('moderation.publish')"
    :refuse-label="t('moderation.reject')"
    :busy="busy"
    :error="error"
    @approve="emit('approve')"
    @refuse="(note) => emit('refuse', note)"
  >
    <dl v-if="fields.length" class="fields">
      <div v-for="f in fields" :key="f.label" class="fields__row">
        <dt>{{ f.label }}</dt>
        <dd>{{ f.value }}</dd>
      </div>
    </dl>
  </ModerationCard>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { displayName, isWife } from '../../utils/lineage'
import { longDate, userLabel } from '../../utils/moderation'
import ModerationCard from './ModerationCard.vue'

const props = defineProps({
  item: { type: Object, required: true },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['approve', 'refuse'])
const { t, locale } = useI18n()

const warnings = computed(() => {
  const p = props.item
  const out = []
  if (p.parent_id == null) out.push(t('moderation.noParent'))
  if (p.hidden_ancestor) {
    const name = displayName(p.hidden_ancestor)
    const key = p.hidden_ancestor.access === 'public' && p.hidden_ancestor.status === 'pending'
      ? 'moderation.ancestorPending'
      : 'moderation.ancestorHidden'
    out.push(t(key, { name }))
  }
  if (p.namesakes?.length) out.push(t(isWife(p) ? 'moderation.namesakeWife' : 'moderation.namesake', { father: p.father?.name, name: p.name.trim() }))
  return out
})

const fields = computed(() =>
  ['designation', 'reference', 'history']
    .filter((f) => props.item[f])
    .map((f) => ({ label: { designation: t('labels.designation'), reference: t('labels.reference'), history: t('labels.history') }[f], value: props.item[f] })),
)

const byline = computed(() => {
  const who = userLabel(t, props.item.creator)
  return [who && t('moderation.addedBy', { name: who }), longDate(props.item.created_at, locale.value)].filter(Boolean).join(' · ')
})
</script>

<style scoped>
.fields { margin: 0; display: flex; flex-direction: column; gap: 10px; font-size: 14px; }
.fields dt { font-size: 12px; color: var(--text-3); }
.fields dd { margin: 2px 0 0; white-space: pre-line; overflow-wrap: anywhere; }
</style>
