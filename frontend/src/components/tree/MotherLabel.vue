<template>
  <router-link v-slot="{ href, navigate }" :to="`/person/${node.id}`" custom>
    <a
      :href="href"
      class="mother-label"
      :class="{ 'mother-label--selected': node.selected, 'mother-label--path': node.onPath }"
      :style="boxStyle"
      :title="text"
      :aria-current="node.selected ? 'true' : undefined"
      :data-mother-id="node.id"
      @click="onClick($event, navigate)"
      @focus="emit('focus', node.id)"
    >
      <span class="mother-label__row" :style="rowStyle">
        <span class="mother-label__chip" :style="chipStyle">{{ node.label }}</span> <span class="mother-label__suffix">{{ t('tree.branchMotherSuffix') }}</span>
      </span>
      <span v-if="node.empty" class="mother-label__empty" :style="emptyStyle">{{ t('tree.noSonsYet') }}</span>
    </a>
  </router-link>
</template>

<script setup>
/**
 * A wife (branch mother) in the accordion tree: not a pill but a label above
 * her sons, a link to her profile: the name in a dashed chip, then
 * «— мать ветки». Positioning (left/top) comes from the parent via attribute
 * fallthrough; sizes from MOTHER/LAYOUT in treeLayout.js.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { LAYOUT, MOTHER } from '../../utils/treeLayout.js'

const props = defineProps({
  /** Placed `mother` node from layoutAccordion (VisibleNode + x, y, w, h). */
  node: { type: Object, required: true },
  /** False right after a pan gesture: the click that ends a drag must not navigate. */
  canNavigate: { type: Function, default: () => true },
})

const emit = defineEmits(['focus'])
const { t } = useI18n()

const text = computed(() => t('tree.motherOf', { name: props.node.label }))

const boxStyle = computed(() => ({
  width: `${props.node.w}px`,
  height: `${props.node.h}px`,
  fontSize: `${MOTHER.fontSize}px`,
}))

// One label row; the chip stands at its top, the rest is the gap above the first son.
const rowStyle = computed(() => ({ height: `${LAYOUT.motherH}px`, gap: `${MOTHER.gap}px` }))
const chipStyle = computed(() => ({ lineHeight: `${MOTHER.lineH}px` }))
const emptyStyle = computed(() => ({
  height: `${LAYOUT.motherH}px`,
  lineHeight: `${LAYOUT.motherH}px`,
  paddingLeft: `${MOTHER.padX + 1}px`,
}))

function onClick(event, navigate) {
  if (!props.canNavigate()) {
    event.preventDefault()
    return
  }
  navigate(event)
}
</script>

<style scoped>
.mother-label {
  position: absolute;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  font-family: var(--font);
  line-height: 1;
  white-space: nowrap;
  text-decoration: none;
  color: var(--text-2);
  border-radius: 6px;
  -webkit-tap-highlight-color: transparent;
}

.mother-label:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.mother-label__row {
  display: flex;
  align-items: flex-start;
  max-width: 100%;
  min-width: 0;
}

.mother-label__chip {
  box-sizing: border-box;
  display: block;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  /* = MOTHER.padY / padX in utils/treeLayout.js; line-height inline from MOTHER.lineH */
  padding: 2px 8px;
  border-radius: 10px;
  background: var(--bg);
  border: 1px dashed var(--mother-border);
  color: var(--text);
  font-weight: 600;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.mother-label__suffix {
  flex: none;
  line-height: 20px;
  color: var(--text-2);
}

.mother-label:hover .mother-label__chip {
  border-color: var(--node-path-border);
  box-shadow: var(--shadow-1);
}

/* On the path or selected: the same outline as a path pill. */
.mother-label--path .mother-label__chip,
.mother-label--selected .mother-label__chip {
  border: 2px solid var(--node-path-border);
  padding: 1px 7px; /* same outer size as the 1px dashed chip */
}

.mother-label__empty {
  display: block;
  font-weight: 500;
  color: var(--text-3);
}

@media (prefers-reduced-motion: reduce) {
  .mother-label__chip { transition: none; }
}
</style>
