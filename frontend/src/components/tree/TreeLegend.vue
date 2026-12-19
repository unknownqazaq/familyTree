<template>
  <ul class="tree-legend">
    <li class="tree-legend__item">
      <span class="tree-legend__swatch tree-legend__swatch--branch" aria-hidden="true"></span>
      {{ t('tree.legend.branch') }}
    </li>
    <li class="tree-legend__item">
      <span class="tree-legend__swatch tree-legend__swatch--leaf" aria-hidden="true"></span>
      {{ t('tree.legend.leaf') }}
    </li>
    <li class="tree-legend__item">
      <span class="tree-legend__swatch tree-legend__swatch--path" aria-hidden="true"></span>
      {{ t('tree.legend.path') }}
    </li>
  </ul>
</template>

<script setup>
/** Pill colour legend, bottom-left on desktop; hidden on phones. */
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<style scoped>
.tree-legend {
  position: absolute;
  left: 16px;
  bottom: 16px;
  z-index: 10;
  display: flex;
  gap: 16px;
  padding: 8px 12px;
  list-style: none;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius-field);
  box-shadow: var(--shadow-1);
  font-size: 13px;
  color: var(--text-2);
  pointer-events: none;
}
.tree-legend__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.tree-legend__swatch {
  width: 22px;
  height: 12px;
  border-radius: 6px;
  box-sizing: border-box;
}
.tree-legend__swatch--branch {
  background: var(--node-branch-bg);
}
.tree-legend__swatch--leaf {
  background: var(--node-leaf-bg);
  border: 1px solid var(--node-leaf-border);
}
.tree-legend__swatch--path {
  background: var(--node-leaf-bg);
  border: 2px solid var(--node-path-border);
}

@media (max-width: 640px) {
  .tree-legend {
    display: none;
  }
}
</style>
