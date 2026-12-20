<template>
  <div :class="['result-card', { 'is-dup': duplicate, 'is-active': active, 'is-compact': compact }]">
    <span class="name-row">
      <span class="person-name">{{ displayName(person) }}</span>
      <span v-if="meta" class="meta">{{ meta }}</span>
      <span v-if="duplicate" class="dup-flag">{{ t('search.maybeDuplicate') }}</span>
    </span>
    <span v-if="pathText" class="path">{{ pathText }}</span>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { displayName, isWife } from '../../utils/lineage'
import { genderOf } from '../../utils/kinship'

/**
 * One search result (board TumSearch): name, «сын/жена X · N колено · N детей»,
 * the line of ancestors under it, and the duplicate flag. Every part but the
 * name is optional: an older backend sends no father, generation or path.
 */
/** Ancestors kept in the compact one-line path. */
const COMPACT_TAIL = 3

const props = defineProps({
  person: { type: Object, required: true },
  /** Shares name and father with another result. */
  duplicate: { type: Boolean, default: false },
  /** Keyboard-selected in the list. */
  active: { type: Boolean, default: false },
  /** Picker option: smaller, the path on one line with an ellipsis. */
  compact: { type: Boolean, default: false },
})

const { t } = useI18n()

const meta = computed(() => {
  const p = props.person
  const parts = []
  if (p.father?.name) {
    const key = isWife(p) ? 'search.wifeOf' : genderOf(p) === 'f' ? 'search.daughterOf' : 'search.sonOf'
    parts.push(t(key, { name: p.father.name }))
  }
  if (!isWife(p) && p.generation) parts.push(t('tree.generation', { n: p.generation }))
  if (typeof p.children_count === 'number') {
    parts.push(p.children_count === 0 ? t('search.noChildren') : t('tree.childrenN', p.children_count))
  }
  return parts.join(' · ')
})

const pathText = computed(() => {
  const path = props.person.path
  if (!Array.isArray(path) || !path.length) return ''
  // Compact (picker): keep the nearest ancestors, they tell namesakes apart.
  const cut = props.compact && path.length > COMPACT_TAIL
  const shown = cut ? path.slice(-COMPACT_TAIL) : path
  return (cut ? '… › ' : '') + shown.map(displayName).join(' › ')
})
</script>

<style scoped>
.result-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--bg);
  color: var(--text);
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.result-card.is-dup { background: var(--warn-bg); }
.result-card:hover { border-color: var(--field-border); background: var(--bg-2); }
.result-card.is-dup:hover { background: var(--warn-bg); }
.result-card.is-active { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }

.name-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  column-gap: 10px;
  row-gap: 2px;
}
.person-name { font-size: 16px; font-weight: 700; }
.meta { font-size: 13px; color: var(--text-2); }
.dup-flag {
  margin-left: auto;
  font-size: 11px;
  font-weight: 600;
  color: var(--warn-text);
}
.path { min-width: 0; overflow-wrap: anywhere; font-size: 12px; line-height: 1.5; color: var(--text-3); }

.result-card.is-compact { gap: 2px; padding: 8px 12px; border: 0; border-radius: 0; background: transparent; }
.result-card.is-compact:hover, .result-card.is-compact.is-active { background: var(--bg-2); box-shadow: none; }
.result-card.is-compact .person-name { font-size: 14px; }
.result-card.is-compact .meta { font-size: 12px; }
.result-card.is-compact .path { overflow: hidden; overflow-wrap: normal; text-overflow: ellipsis; white-space: nowrap; }

@media (prefers-reduced-motion: reduce) {
  .result-card { transition: none; }
}
</style>
