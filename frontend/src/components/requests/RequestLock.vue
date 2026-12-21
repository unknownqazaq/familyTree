<template>
  <span class="request-lock">
    {{ t(textKey) }}
    <router-link v-if="link" :to="link.to" class="request-lock__link" @click="emit('go')">{{ link.text }}</router-link>
  </span>
</template>

<script setup>
/**
 * Why a record of an open request cannot be moved, hidden or deleted here, or
 * have somebody added under it (`adding`), and where it can be: the author of
 * the request in the family panel, staff once they decide it. `person.request_mine` (GET /persons/:id) says whose it is:
 * the creator and the editors of a record may each have sent it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../../stores/auth'
import { isWife } from '../../utils/lineage'

const props = defineProps({
  person: { type: Object, required: true },
  /** The father (or mother) when the viewer sees them. */
  parent: { type: Object, default: null },
  /** The husband of that mother, when the viewer sees him. */
  husband: { type: Object, default: null },
  /** Somebody is being added under the person, rather than the person changed. */
  adding: { type: Boolean, default: false },
})
/** `go`: the link was followed. */
const emit = defineEmits(['go'])
const { t } = useI18n()
const auth = useAuthStore()

const isMine = computed(() => !!props.person.request_mine)
const textKey = computed(() => {
  const add = props.adding ? 'Add' : ''
  if (isMine.value) return `person.locked${add}`
  return auth.isStaff ? `person.locked${add}Staff` : `person.locked${add}Other`
})
const link = computed(() => {
  if (isMine.value && props.adding) {
    // The family of which the children are rows: his, or for a mother her husband's at her block.
    const { parent, person } = props
    let text = t('family.openFamily', { name: person.name })
    if (isWife(person)) text = parent ? t('family.openFamily', { name: parent.name }) : t('person.husbandFamily')
    return { to: { name: 'tree-family', params: { id: person.id } }, text }
  }
  if (isMine.value) {
    // The family in which the person is a row; a mother's opens her husband's at her block.
    const { parent, husband, person } = props
    const head = parent ?? person
    let text = t('family.openFamily', { name: head.name })
    if (isWife(parent)) text = husband ? t('family.openFamily', { name: husband.name }) : t('person.husbandFamily')
    return { to: { name: 'tree-family', params: { id: head.id } }, text }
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
