<template>
  <section class="lineage card" :aria-busy="status === 'loading' ? 'true' : undefined">
    <h2 class="lineage__title">{{ t('profile.lineTitle') }}</h2>

    <ul v-if="status === 'loading'" class="lineage__skeleton" :aria-label="t('profile.loading')">
      <li v-for="n in 5" :key="n" class="lineage__skeleton-row"><span></span></li>
    </ul>

    <div v-else-if="status === 'error'" class="lineage__error" role="alert">
      <span>{{ t('profile.lineFailed') }}</span>
      <button type="button" class="lineage__retry" @click="emit('retry')">{{ t('tree.retry') }}</button>
    </div>

    <ol v-else class="lineage__list" :class="{ 'lineage__list--numbered': numbered }">
      <li v-if="status === 'hidden'" class="lineage__row lineage__row--hidden">
        <span class="lineage__dot" aria-hidden="true"></span>
        <span class="lineage__hidden">{{ t('profile.lineHiddenAbove') }}</span>
      </li>
      <li
        v-for="(item, i) in items"
        :key="item.type === 'node' ? item.person.id : `gap-${i}`"
        class="lineage__row"
        :class="{
          'lineage__row--current': item.type === 'node' && item.person.id === currentId,
          'lineage__row--mother': isMotherRow(item),
        }"
      >
        <template v-if="isMotherRow(item)">
          <span v-if="numbered" class="lineage__gen" aria-hidden="true"></span>
          <span class="lineage__dot lineage__dot--mother" aria-hidden="true"></span>
          <i18n-t keypath="profile.throughMother" tag="span" scope="global" class="lineage__mother">
            <template #name>
              <router-link :to="'/person/' + item.person.id" class="lineage__mother-link">{{ item.person.name }}</router-link>
            </template>
          </i18n-t>
        </template>
        <template v-else-if="item.type === 'node'">
          <span v-if="numbered" class="lineage__gen">{{ item.gen }}</span>
          <span class="lineage__dot" aria-hidden="true"></span>
          <router-link
            :to="'/person/' + item.person.id"
            class="lineage__link"
            :aria-current="item.person.id === currentId ? 'page' : undefined"
            :title="item.person.name"
          >
            <span class="lineage__name">{{ item.person.name }}</span>
          </router-link>
        </template>
        <template v-else>
          <span v-if="numbered" class="lineage__gen" aria-hidden="true"></span>
          <span class="lineage__dot lineage__dot--gap" aria-hidden="true"></span>
          <button type="button" class="lineage__gap" @click="emit('expand')">
            {{ t('profile.lineMore', { gens: t('plural.generations', item.count) }) }}
          </button>
        </template>
      </li>
    </ol>
  </section>
</template>

<script setup>
/**
 * Line of ancestors, root first: generation number, dot, linked name; the
 * person is highlighted. A wife (branch mother, gen null) is not a generation:
 * she is a «через мать: {name}» row without a number between father and son,
 * or, on her own profile, the highlighted row without a number.
 * A gap item (collapseLineage) is a button that emits
 * `expand`. `hidden`: the line is cut by a hidden record — no generation
 * numbers and a «hidden records above» first row. `error` emits `retry`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { isWife } from '../../utils/lineage'

const props = defineProps({
  /** LineageItem[] from collapseLineage. */
  items: { type: Array, required: true },
  /** 'loading' | 'root' | 'hidden' | 'error' */
  status: { type: String, required: true },
  currentId: { type: Number, required: true },
})

const emit = defineEmits(['expand', 'retry'])
const { t } = useI18n()

const numbered = computed(() => props.status === 'root')
const isMotherRow = (item) => item.type === 'node' && isWife(item.person) && item.person.id !== props.currentId
</script>

<style scoped>
.lineage {
  margin-bottom: 0;
  padding: 20px;
}

.lineage__title {
  margin-bottom: 12px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-2);
}

.lineage__list {
  position: relative;
  list-style: none;
}

.lineage__row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
}

/* vertical connector through the dots */
.lineage__row + .lineage__row::before {
  content: '';
  position: absolute;
  top: -18px;
  height: 36px;
  width: 2px;
  left: 4px;
  background: var(--edge);
  z-index: 0;
}
.lineage__list--numbered .lineage__row + .lineage__row::before {
  left: calc(28px + 10px + 4px);
}

.lineage__gen {
  flex: none;
  width: 28px;
  text-align: right;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
}

.lineage__dot {
  position: relative;
  z-index: 1;
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--bg);
  border: 2px solid var(--accent);
}
.lineage__dot--gap {
  border-style: dashed;
  border-color: var(--edge);
}
.lineage__dot--mother {
  width: 6px;
  height: 6px;
  margin: 0 2px;
  border-width: 0;
  background: var(--edge);
}
.lineage__row--mother {
  min-height: 30px;
}
.lineage__mother {
  min-width: 0;
  padding: 0 6px;
  font-size: 13px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lineage__mother-link {
  color: var(--text);
  font-weight: 600;
}
.lineage__row--hidden .lineage__dot {
  border-style: dashed;
  border-color: var(--text-2);
}

.lineage__link {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 32px;
  padding: 4px 10px;
  margin-left: -4px;
  border-radius: var(--radius-field);
  color: var(--text);
  font-size: 15px;
  font-weight: 500;
}
.lineage__link:hover {
  background: var(--bg-2);
  color: var(--text);
}
.lineage__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lineage__row--current .lineage__dot {
  background: var(--accent);
}
.lineage__row--current .lineage__link,
.lineage__row--current .lineage__link:hover {
  background: var(--accent);
  color: var(--accent-contrast);
  font-weight: 600;
}

.lineage__hidden {
  font-size: 14px;
  font-style: italic;
  color: var(--text-2);
}

.lineage__gap {
  padding: 4px 10px;
  margin-left: -4px;
  background: transparent;
  border: 1px dashed var(--node-path-border);
  border-radius: 999px;
  color: var(--text-2);
  font: 500 14px var(--font);
  cursor: pointer;
}
.lineage__gap:hover {
  background: var(--bg-2);
  color: var(--text);
}

.lineage__error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 14px;
  color: var(--danger);
}
.lineage__retry {
  padding: 2px 8px;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--accent);
  font: 500 14px var(--font);
  cursor: pointer;
}
.lineage__retry:hover {
  background: var(--bg-2);
  color: var(--accent-hover);
}

.lineage__skeleton {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 6px 0;
}
.lineage__skeleton-row span {
  display: block;
  height: 14px;
  width: 70%;
  border-radius: 7px;
  background: var(--bg-2);
  animation: lineage-pulse 1.2s ease-in-out infinite alternate;
}
.lineage__skeleton-row:nth-child(even) span { width: 55%; }
@keyframes lineage-pulse {
  from { opacity: 1; }
  to { opacity: 0.45; }
}
@media (prefers-reduced-motion: reduce) {
  .lineage__skeleton-row span { animation: none; }
}
</style>
