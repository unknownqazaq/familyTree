<template>
  <div :class="['change', `change--${tone}`]">
    <p class="change__action">{{ actionText(t, line) }}</p>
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
        <p v-if="line.was?.order.length" class="change__order"><span class="change__tag">{{ t('moderation.was') }}:</span> {{ line.was.order.join(', ') }}</p>
        <p v-if="line.now.order.length" class="change__order">
          <span class="change__tag">{{ t(line.was?.order.length ? 'moderation.now' : 'change.newOrder') }}:</span> {{ line.now.order.join(', ') }}
        </p>
      </template>
      <p v-else-if="line.action === 'move'" class="change__parent">
        <del>{{ parent(line.was) }}</del>
        <span class="change__arrow" aria-hidden="true">→</span>
        <ins>{{ parent(line.now) }}</ins>
      </p>
      <p v-else-if="namesParent" class="change__parent">{{ parentText(t, line.now) }}</p>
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
import { actionText, parentText } from '../../utils/requests'

const props = defineProps({
  /** A Line of utils/family.js, its notes already in words. */
  line: { type: Object, required: true },
})
const { t } = useI18n()

const differs = (field) => !!props.line.was && !!props.line.now && props.line.was[field] !== props.line.now[field]
const isEdited = computed(() => differs('name') || differs('gender'))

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
  return state.parentKind || isWife(state) ? parentText(t, state) : state.parentName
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
