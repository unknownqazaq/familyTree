<template>
  <ul class="chips">
    <li v-for="p in people" :key="p.id">
      <router-link
        :to="'/person/' + p.id"
        class="chip"
        :class="p.has_children ? 'chip--branch' : 'chip--leaf'"
        :title="p.name"
      >
        <span class="chip__label">{{ p.name }}</span>
        <span v-if="badgeOf(p)" class="chip__badge" :class="`chip__badge--${badgeOf(p)}`">
          {{ t(`tree.badge.${badgeOf(p)}`) }}
        </span>
        <span v-if="p.has_children" class="chip__chevron" aria-hidden="true">›</span>
      </router-link>
    </li>
  </ul>
</template>

<script setup>
/**
 * People as tree-style pills linking to their profiles: with children →
 * branch fill and «›», without → outline (same look as TreePill).
 */
import { useI18n } from 'vue-i18n'
import { visibilityBadge } from '../../utils/permissions.js'

defineProps({
  /** Person[] in display order. */
  people: { type: Array, required: true },
})

const { t } = useI18n()
const badgeOf = (p) => visibilityBadge(p)
</script>

<style scoped>
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  list-style: none;
}
.chips li {
  min-width: 0;
  max-width: 100%;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 14px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.chip:hover { box-shadow: var(--shadow-1); border-color: var(--node-path-border); }

.chip--branch,
.chip--branch:hover {
  background: var(--node-branch-bg);
  color: var(--node-branch-text);
}
.chip--leaf,
.chip--leaf:hover {
  background: transparent;
  color: var(--text-2);
}
.chip--leaf { border-color: var(--line); }

.chip__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.chip__chevron {
  flex: none;
  font-size: 16px;
}
.chip__badge {
  flex: none;
  padding: 2px 6px;
  border: 1px solid currentColor;
  border-radius: 999px;
  background: var(--bg);
  font-size: 10px;
  font-weight: 600;
}
.chip__badge--pending { color: var(--warn); }
.chip__badge--rejected { color: var(--danger); }
.chip__badge--private { color: var(--text-2); }

@media (prefers-reduced-motion: reduce) {
  .chip { transition: none; }
}
</style>
