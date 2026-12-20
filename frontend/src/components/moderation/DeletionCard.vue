<template>
  <ModerationCard
    :item="item"
    :warnings="warnings"
    :byline="byline"
    :approve-label="t('tree.actions.delete')"
    :refuse-label="t('moderation.keep')"
    approve-danger
    :can-approve="!item.has_wives"
    :busy="busy"
    :error="error"
    @approve="approve"
    @refuse="(note) => emit('refuse', note)"
  />
</template>

<script setup>
/** An author asks to delete a record that everyone sees, or saw before it was hidden. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { displayName } from '../../utils/lineage'
import { visibilityBadge } from '../../utils/permissions'
import { longDate, userLabel } from '../../utils/moderation'
import ModerationCard from './ModerationCard.vue'

const props = defineProps({
  item: { type: Object, required: true },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['approve', 'refuse'])
const { t, locale } = useI18n()

const warnings = computed(() => [
  visibilityBadge(props.item) && t('moderation.deleteHidden'),
  props.item.has_wives && t('moderation.deleteHasWives'),
  props.item.children_count && t('moderation.deleteOrphans', props.item.children_count),
].filter(Boolean))

const byline = computed(() => {
  const who = userLabel(t, props.item.requester)
  return [who && t('moderation.deletionBy', { name: who }), longDate(props.item.requested_at, locale.value)].filter(Boolean).join(' · ')
})

/** There is no way back from this one: asked once more. */
function approve() {
  if (confirm(t('moderation.deleteConfirm', { name: displayName(props.item) }))) emit('approve')
}
</script>
