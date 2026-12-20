<template>
  <span class="request-lock">
    {{ t(textKey) }}
    <router-link v-if="link" :to="link.to" class="request-lock__link" @click="emit('go')">{{ link.text }}</router-link>
  </span>
</template>

<script setup>
/**
 * Why a record of an open request cannot be moved, hidden or deleted here, and
 * where it can be: its author in the family panel, staff once they decide it.
 * The author of the request is the creator of the record: it was added or
 * submitted again by them.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../../stores/auth'
import { isCreator } from '../../utils/permissions'

const props = defineProps({
  person: { type: Object, required: true },
  /** The father (or mother) when the viewer sees them. */
  parent: { type: Object, default: null },
})
/** `go`: the link was followed. */
const emit = defineEmits(['go'])
const { t } = useI18n()
const auth = useAuthStore()

const isAuthor = computed(() => isCreator(props.person, auth.user))
const textKey = computed(() => {
  if (isAuthor.value) return 'person.locked'
  return auth.isStaff ? 'person.lockedStaff' : 'person.lockedOther'
})
const link = computed(() => {
  if (isAuthor.value) {
    // The family in which the person is a row; a mother's opens at her block.
    const head = props.parent ?? props.person
    return { to: { name: 'tree-family', params: { id: head.id } }, text: t('family.openFamily', { name: head.name }) }
  }
  // The panel does not change people of somebody else's request.
  if (auth.isStaff) return { to: { name: 'moderation' }, text: t('family.lockedLink') }
  return null
})
</script>

<style scoped>
/* The padding makes the target 44px high, more than the line. */
.request-lock__link { padding: 14px 0; font-weight: 600; white-space: nowrap; }
</style>
