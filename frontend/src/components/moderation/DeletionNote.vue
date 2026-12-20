<template>
  <div v-if="person?.deletion_requested" class="mod-note" role="note">
    <p class="mod-note__title">{{ t('moderation.note.deletion') }}</p>
    <p>{{ t('moderation.note.deletionHint') }}</p>
    <p v-if="failed" role="alert">{{ t('moderation.note.cancelFailed') }}</p>
    <button v-if="canCancel" type="button" class="btn btn-ghost mod-note__cancel" :disabled="busy" @click="cancel">
      {{ t('moderation.note.cancelDeletion') }}
    </button>
  </div>
</template>

<script setup>
/** The record waits for a moderator to delete it; the author may change their mind. */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../../stores/auth'
import { useTreeStore } from '../../stores/tree'
import { canDeletePerson } from '../../utils/permissions'

const props = defineProps({ person: { type: Object, default: null } })
const emit = defineEmits(['cancelled'])
const { t } = useI18n()
const auth = useAuthStore()
const tree = useTreeStore()

const busy = ref(false)
const failed = ref(false)
const canCancel = computed(() => canDeletePerson(props.person, auth.user))

async function cancel() {
  const id = props.person.id
  busy.value = true
  failed.value = false
  try {
    await tree.cancelDeletion(id)
    if (props.person?.id === id) emit('cancelled')
  } catch {
    failed.value = true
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
.mod-note p { margin: 0; }
.mod-note__title { font-weight: 700; }
.mod-note__cancel { align-self: flex-start; margin-top: 8px; }
</style>
