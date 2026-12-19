<template>
  <button
    type="button"
    class="pill"
    :class="`pill--${node.kind}`"
    :style="boxStyle"
    :tabindex="focused ? 0 : -1"
    :title="node.label"
    :aria-label="ariaLabel"
    :aria-current="node.kind === 'selected' ? 'true' : undefined"
    :data-node-id="node.id"
    @click="emit('select', node.id)"
    @focus="emit('focus', node.id)"
  >
    <span class="pill__label">{{ node.label }}</span>
    <span v-if="badge" class="pill__badge" :class="`pill__badge--${badge}`" aria-hidden="true">
      {{ t(`tree.badge.${badge}`) }}
    </span>
    <span v-if="node.childCount != null" class="pill__count" aria-hidden="true">{{ node.childCount }}</span>
    <span v-else-if="node.hasChildren" class="pill__chevron" aria-hidden="true">›</span>
  </button>
</template>

<script setup>
/**
 * One person in the accordion tree: a rounded "pill" button.
 * Positioning (left/top) comes from the parent via attribute fallthrough.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { visibilityBadge } from '../../utils/permissions.js'
import { PILL } from '../../utils/treeLayout.js'

const props = defineProps({
  /** PlacedNode from layoutAccordion (VisibleNode + x, y, w, h). */
  node: { type: Object, required: true },
  /** Holds the roving tabindex (tabindex=0). */
  focused: { type: Boolean, default: false },
})

const emit = defineEmits(['select', 'focus'])
const { t } = useI18n()

const badge = computed(() => visibilityBadge(props.node.person))

// Padding, gap and label size come from PILL so layout widths match the render.
const boxStyle = computed(() => ({
  width: `${props.node.w}px`,
  height: `${props.node.h}px`,
  borderRadius: `${props.node.h / 2}px`,
  padding: `0 ${PILL.padRight}px 0 ${PILL.padLeft}px`,
  gap: `${PILL.gap}px`,
  fontSize: `${PILL.fontSize}px`,
}))

const ariaLabel = computed(() => {
  const n = props.node
  if (n.kind === 'collapsed') return `${n.label}, ${t('tree.showAncestors')}`
  const parts = [n.label]
  if (badge.value) parts.push(t(`tree.badge.${badge.value}`))
  parts.push(t('tree.generation', { n: n.depth + 1 }))
  if (n.childCount != null) parts.push(t('tree.childrenCount', { n: n.childCount }))
  return parts.join(', ')
})
</script>

<style scoped>
.pill {
  position: absolute;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  /* padding, gap, font-size: inline from PILL (utils/treeLayout.js) */
  margin: 0;
  border: 1px solid transparent;
  font-family: var(--font);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  text-align: left;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.pill:hover {
  box-shadow: var(--shadow-1);
}

.pill:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.pill__label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pill__count {
  /* sizes below must match PILL (count, chevron, badge) in utils/treeLayout.js */
  flex: none;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.pill__chevron {
  flex: none;
  font-size: 16px;
  line-height: 1;
}

.pill__badge {
  flex: none;
  padding: 2px 6px;
  border: 1px solid currentColor;
  border-radius: 999px;
  background: var(--bg);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}
.pill__badge--pending { color: var(--warn); }
.pill__badge--rejected { color: var(--danger); }
.pill__badge--private { color: var(--text-2); }

/* ── kinds ─────────────────────────────────────────────────────────────── */
.pill--branch {
  background: var(--node-branch-bg);
  color: var(--node-branch-text);
}
.pill--branch:hover { border-color: var(--node-path-border); }

.pill--leaf {
  background: var(--node-leaf-bg);
  border-color: var(--node-leaf-border);
  color: var(--node-leaf-text);
}
.pill--leaf:hover { border-color: var(--node-path-border); }

.pill--path {
  background: var(--node-leaf-bg);
  border: 2px solid var(--node-path-border);
  color: var(--text);
  font-weight: 600;
}

.pill--selected {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-contrast);
  font-weight: 600;
  box-shadow: var(--shadow-2);
}
.pill--selected:hover { background: var(--accent-hover); border-color: var(--accent-hover); }

.pill--collapsed {
  background: var(--bg-2);
  border: 1px dashed var(--node-path-border);
  color: var(--text-2);
}
.pill--collapsed:hover { color: var(--text); }

@media (prefers-reduced-motion: reduce) {
  .pill { transition: none; }
}
</style>
