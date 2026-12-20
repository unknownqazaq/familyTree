<template>
  <aside class="lineage card" :aria-busy="status === 'loading' ? 'true' : undefined">
    <h2 class="lineage__title">{{ name ? t('profile.lineOf', { name }) : t('profile.lineTitle') }}</h2>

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
          'lineage__row--gap': item.type === 'gap',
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
          <span v-if="numbered" class="lineage__gen" aria-hidden="true">{{ gapRange(i) }}</span>
          <span class="lineage__dot lineage__dot--gap" aria-hidden="true"></span>
          <button type="button" class="lineage__gap" @click="emit('expand')">
            {{ t('profile.lineMore', { gens: t('plural.generations', item.count) }) }}
          </button>
        </template>
      </li>
    </ol>
  </aside>
</template>

<script setup>
/**
 * Line of ancestors, root first (boards ProfileB, P3Profile): generation
 * number, dot, linked name; the person is a filled row. The title names the
 * person («Линия рода · Сақаба»). A wife (branch mother, gen null) is not a
 * generation: she is a «через мать: {name}» row without a number between
 * father and son, or, on her own profile, the highlighted row without a number.
 * A gap item (collapseLineage) is a button that emits `expand`; its number
 * cell shows the hidden generations («4–7»). `hidden`: the line is cut by a
 * hidden record — no generation numbers and a «hidden records above» first
 * row. `error` emits `retry`.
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
  /** The person's name for the title; without it the title is plain «Линия рода». */
  name: { type: String, default: '' },
})

const emit = defineEmits(['expand', 'retry'])
const { t } = useI18n()

const numbered = computed(() => props.status === 'root')
const isMotherRow = (item) => item.type === 'node' && isWife(item.person) && item.person.id !== props.currentId

/** «4–7»: the generations a gap stands for, counted from the numbered row above it. */
function gapRange(index) {
  const gap = props.items[index]
  for (let i = index - 1; i >= 0; i--) {
    const gen = props.items[i].gen
    if (props.items[i].type === 'node' && typeof gen === 'number') {
      return gap.count > 1 ? `${gen + 1}–${gen + gap.count}` : String(gen + 1)
    }
  }
  return ''
}
</script>

<style scoped>
/* Board ProfileB: white card, radius 16, rows of number | dot | name. */
.lineage {
  display: flex;
  flex-direction: column;
  margin-bottom: 0;
  padding: 20px 20px 16px;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: none;
}

.lineage__title {
  margin: 0 0 10px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-2);
  overflow-wrap: anywhere;
}

.lineage__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  list-style: none;
}

.lineage__row {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 40px;
  font-size: 14px;
}
.lineage__list--numbered .lineage__row {
  grid-template-columns: 28px 16px minmax(0, 1fr);
}

.lineage__gen {
  text-align: right;
  font-size: 12px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
  white-space: nowrap;
}

.lineage__dot {
  justify-self: center;
  width: 10px;
  height: 10px;
  box-sizing: border-box;
  border-radius: 50%;
  background: var(--bg);
  border: 2px solid var(--accent);
}
.lineage__dot--gap {
  border-color: var(--mother-border);
}
.lineage__row--hidden .lineage__dot {
  border-style: dashed;
  border-color: var(--text-2);
}

/* «через мать: Күнбөпе» (P3Profile): a thin bar in the dot column, small text */
.lineage__row--mother {
  min-height: 30px;
  font-size: 12px;
}
.lineage__dot--mother {
  width: 2px;
  height: 22px;
  border: 0;
  border-radius: 0;
  background: var(--node-leaf-border);
}
.lineage__mother {
  min-width: 0;
  padding: 0 10px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lineage__mother-link {
  color: var(--text);
  font-weight: 600;
}

.lineage__link {
  min-width: 0;
  display: flex;
  align-items: center;
  padding: 8px 10px;
  border-radius: 10px;
  color: var(--text);
  font-size: 14px;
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
  font-weight: 700;
}

.lineage__hidden {
  font-size: 14px;
  font-style: italic;
  color: var(--text-2);
}

.lineage__gap {
  justify-self: stretch;
  padding: 8px 10px;
  background: var(--bg-2);
  border: 0;
  border-radius: 10px;
  color: var(--text-2);
  font: 500 14px var(--font);
  text-align: left;
  cursor: pointer;
}
.lineage__gap:hover {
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

/* Board ProfilePhone: tighter rows, the person in accent text without a fill. */
@media (max-width: 640px) {
  .lineage { padding: 14px 18px; }
  .lineage__title {
    margin-bottom: 6px;
    font-size: 14px;
  }
  .lineage__list { gap: 2px; }
  .lineage__row { min-height: 34px; grid-template-columns: 14px minmax(0, 1fr); }
  .lineage__list--numbered .lineage__row { grid-template-columns: 26px 14px minmax(0, 1fr); }
  .lineage__row--mother { min-height: 26px; }
  .lineage__dot { width: 8px; height: 8px; }
  .lineage__dot--mother { width: 2px; height: 18px; }
  .lineage__link { padding: 6px 8px; }
  .lineage__row--current .lineage__link,
  .lineage__row--current .lineage__link:hover {
    background: transparent;
    color: var(--accent);
  }
  .lineage__gap { padding: 6px 8px; }
}
</style>
