<template>
  <div v-if="person?.deletion_requested" ref="root" class="mod-note" role="note" tabindex="-1">
    <p class="mod-note__title">{{ t('moderation.note.deletion') }}</p>
    <p>{{ visibilityBadge(person) ? t('moderation.note.deletionHintHidden') : t('moderation.note.deletionHint') }}</p>
    <p v-if="failed" role="alert">{{ failed === 'gone' ? t('moderation.note.alreadyDeleted') : t('moderation.note.cancelFailed') }}</p>
    <button v-if="canCancel && failed !== 'gone'" type="button" class="btn btn-ghost mod-note__cancel" :disabled="busy" @click="cancel">
      {{ t('moderation.note.cancelDeletion') }}
    </button>
    <p v-else-if="!canCancel && auth.isStaff"><router-link to="/moderation?tab=deletions">{{ t('moderation.note.openQueue') }}</router-link></p>
  </div>
</template>

<script setup>
/** The record waits for a moderator to delete it; the author may change their mind. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../../stores/auth'
import { useTreeStore } from '../../stores/tree'
import { isCreator, visibilityBadge } from '../../utils/permissions'

const props = defineProps({ person: { type: Object, default: null } })
const emit = defineEmits(['cancelled'])
const { t } = useI18n()
const auth = useAuthStore()
const tree = useTreeStore()

const busy = ref(false)
/** '' | 'gone' | 'error' */
const failed = ref('')
watch(() => props.person?.id, () => { failed.value = '' })
const root = ref(null)
defineExpose({ focus: () => root.value?.focus() })
const canCancel = computed(() => isCreator(props.person, auth.user))

async function cancel() {
  const id = props.person.id
  busy.value = true
  failed.value = ''
  try {
    await tree.cancelDeletion(id)
    if (props.person?.id === id) emit('cancelled')
  } catch (e) {
    failed.value = e.response?.status === 404 ? 'gone' : 'error'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.mod-note {
  margin-bottom: 16px; padding: 14px 18px;
  display: flex; flex-direction: column; gap: 4px;
  border-radius: var(--radius-card);
  background: var(--warn-bg); color: var(--warn-text);
  font-size: 14px;
}
.mod-note:focus { outline: 2px solid currentColor; outline-offset: 2px; }
.mod-note p { margin: 0; }
.mod-note__title { font-weight: 700; }
.mod-note__cancel { align-self: flex-start; margin-top: 8px; }
</style>
