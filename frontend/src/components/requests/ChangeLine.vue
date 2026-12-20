<template>
  <div :class="['change', `change--${tone}`]">
    <p class="change__action">{{ label }}</p>
    <div class="change__body">
      <p v-if="line.action === 'add'" class="change__main"><ins>{{ person(line.now) }}</ins></p>
      <p v-else-if="line.action === 'delete'" class="change__main"><del>{{ person(line.was) }}</del></p>
      <p v-else-if="isEdited" class="change__main">
        <del>{{ differs('gender') ? person(line.was) : line.was.name }}</del>
        <span class="change__arrow" aria-hidden="true">→</span>
        <ins>{{ differs('gender') ? person(line.now) : line.now.name }}</ins>
      </p>
      <p v-else class="change__main">{{ line.action === 'order' ? line.name : person(line.now) }}</p>

      <template v-if="line.action === 'order'">
        <p v-if="line.was" class="change__order"><span class="change__tag">{{ t('moderation.was') }}:</span> {{ line.was.order.join(', ') }}</p>
        <p v-if="line.now.order.length" class="change__order">
          <span class="change__tag">{{ t(line.was ? 'moderation.now' : 'change.newOrder') }}:</span> {{ line.now.order.join(', ') }}
        </p>
      </template>
      <p v-else-if="line.action === 'move'" class="change__parent">
        <del>{{ parent(line.was) }}</del>
        <span class="change__arrow" aria-hidden="true">→</span>
        <ins>{{ parent(line.now) }}</ins>
      </p>
      <p v-else-if="namesParent" class="change__parent">{{ line.now.parentKind || isWife(line.now) ? parent(line.now) : t('change.parent', { name: line.now.parentName }) }}</p>
    </div>
    <p v-for="note in line.notes" :key="note" class="change__note">{{ note }}</p>
  </div>
</template>

<script setup>
/**
 * One change «было → стало»: in the family panel before it is sent, in «Мои
 * заявки» and in a request of the moderation page.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { isWife } from '../../utils/lineage'

const props = defineProps({
  /** A Line of utils/family.js, its notes already in words. */
  line: { type: Object, required: true },
})
const { t } = useI18n()

const differs = (field) => !!props.line.was && !!props.line.now && props.line.was[field] !== props.line.now[field]
const isEdited = computed(() => differs('name') || differs('gender'))

/** «Переименовать · Перенести»: one change may do both. */
const label = computed(() => {
  const { action } = props.line
  const isEdit = action === 'change' || (action === 'move' && isEdited.value)
  const parts = [isEdit && (differs('gender') ? 'change' : 'rename'), action !== 'change' && action]
  return parts.filter(Boolean).map((part) => t(`change.action.${part}`)).join(' · ')
})
/** The title names the head of the family; anybody else has to be named here. */
const namesParent = computed(() => {
  const { action, now, isHead } = props.line
  return !isHead && (action === 'add' || action === 'resubmit') && !now.ofHead && !!now.parentName
})
const TONES = { add: 'add', resubmit: 'add', delete: 'delete' }
const tone = computed(() => TONES[props.line.action] ?? 'edit')

/** «Ерболат, сын» */
function person(state) {
  const role = isWife(state) ? t('family.wife') : state.gender === 'f' ? t('family.daughter') : t('family.son')
  return `${state.name}, ${role}`
}

function parent(state) {
  if (!state.parentName) return t('change.noParent')
  const name = { name: state.parentName }
  if (isWife(state)) return t('change.husband', name)
  if (!state.parentKind) return state.parentName
  return state.parentKind === 'wife' ? t('change.mother', name) : t('change.father', name)
}
</script>

<style scoped>
.change {
  display: grid;
  grid-template-columns: 130px minmax(0, 1fr);
  gap: 2px 12px;
  align-items: baseline;
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--bg);
}
.change__action { font-size: 14px; font-weight: 600; }
.change--add .change__action { color: var(--mark-add-text); }
.change--edit .change__action { color: var(--mark-edit-text); }
.change--delete .change__action { color: var(--mark-delete-text); }

.change__main { font-size: 16px; font-weight: 500; overflow-wrap: anywhere; }
.change__parent, .change__order { margin-top: 2px; font-size: 14px; color: var(--text-2); overflow-wrap: anywhere; }
.change__tag { color: var(--text-3); }
.change__arrow { margin: 0 6px; color: var(--text-2); }
.change del { color: var(--mark-delete-text); font-weight: 400; }
.change ins { color: var(--mark-add-text); font-weight: 600; text-decoration: none; }
.change__note { grid-column: 1 / -1; font-size: 13px; color: var(--mark-edit-text); overflow-wrap: anywhere; }

@media (max-width: 640px) {
  .change { grid-template-columns: minmax(0, 1fr); }
}
</style>
