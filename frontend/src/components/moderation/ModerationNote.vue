<template>
  <div v-if="visible" class="mod-note" role="note">
    <p class="mod-note__title">{{ title }}</p>
    <p v-if="person.moderation_note?.note" class="mod-note__reason">{{ t('moderation.note.reason', { reason: person.moderation_note.note }) }}</p>
    <p v-if="rejected">{{ t('moderation.note.fix') }}</p>
  </div>
</template>

<script setup>
/** The moderator's answer. The server sends it only to those who may edit. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({ person: { type: Object, default: null } })
const { t } = useI18n()

const action = computed(() => props.person?.moderation_note?.action)
const rejected = computed(() => action.value === 'rejected')
const title = computed(() => ({
  rejected: t('moderation.note.rejected'),
  reverted: t('moderation.note.reverted'),
  kept: t('moderation.note.kept'),
})[action.value])
const visible = computed(() => !!title.value)
</script>

<style scoped>
.mod-note {
  margin-bottom: 16px; padding: 14px 18px;
  display: flex; flex-direction: column; gap: 4px;
  border-radius: var(--radius-card);
  background: var(--warn-bg); color: var(--warn-text);
  font-size: 14px;
}
.mod-note p { margin: 0; }
.mod-note__title { font-weight: 700; }
.mod-note__reason { white-space: pre-line; overflow-wrap: anywhere; }
</style>
