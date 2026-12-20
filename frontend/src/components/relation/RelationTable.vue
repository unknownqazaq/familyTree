<template>
  <table class="relation-table" :class="{ 'relation-table--single': single, 'relation-table--compact': compact }">
    <caption class="sr-only">{{ t('relation.caption') }}</caption>
    <colgroup>
      <col class="relation-table__gen-col" />
      <col />
      <col v-if="!single" />
    </colgroup>
    <thead>
      <tr>
        <th scope="col" class="relation-table__gen">{{ t('relation.colGen') }}</th>
        <template v-if="single">
          <th scope="col">{{ t('relation.colLine', { name: descendantName }) }}</th>
        </template>
        <template v-else>
          <th scope="col">{{ t('relation.colLine', { name: nameA }) }}</th>
          <th scope="col">{{ t('relation.colLine', { name: nameB }) }}</th>
        </template>
      </tr>
    </thead>
    <tbody>
      <tr v-if="relation.kind === 'common'" class="relation-table__row--ancestor">
        <th scope="row" class="relation-table__gen">{{ genLabel(relation.lcaGen) }}</th>
        <td colspan="2" class="relation-table__cell">
          <router-link
            v-if="compact"
            :to="'/person/' + relation.lca.id"
            class="relation-table__link relation-table__ancestor-text"
            :title="relation.lca.name"
          >
            {{ relation.lca.name }}
          </router-link>
          <i18n-t v-else keypath="relation.commonAncestor" tag="strong" scope="global" class="relation-table__ancestor-text">
            <template #name>
              <router-link :to="'/person/' + relation.lca.id" class="relation-table__link" :title="relation.lca.name">
                {{ relation.lca.name }}
              </router-link>
            </template>
          </i18n-t>
        </td>
      </tr>

      <template v-if="single">
        <tr v-for="row in relation.rows" :key="row.gen" class="relation-table__row relation-table__row--line">
          <th scope="row" class="relation-table__gen">{{ genLabel(row.gen) }}</th>
          <td class="relation-table__cell" :class="{ 'relation-table__cell--hit': isHit(row.a ?? row.b) }">
            <router-link
              :to="'/person/' + (row.a ?? row.b).id"
              class="relation-table__link"
              :class="{ 'relation-table__link--chip': compact }"
              :title="(row.a ?? row.b).name"
            >
              {{ (row.a ?? row.b).name }}
            </router-link>
            <small v-if="motherOf(row, row.a ? 'a' : 'b', true)" class="relation-table__mother">
              {{ t('relation.motherNote', { name: displayName(motherOf(row, row.a ? 'a' : 'b', true)) }) }}
            </small>
          </td>
        </tr>
      </template>

      <template v-else>
        <tr v-for="row in relation.rows" :key="row.gen" class="relation-table__row relation-table__row--line">
          <th scope="row" class="relation-table__gen">{{ genLabel(row.gen) }}</th>
          <td
            v-for="side in ['a', 'b']"
            :key="side"
            class="relation-table__cell"
            :class="{ 'relation-table__cell--hit': row[side] && row[side].id === (side === 'a' ? aId : bId) }"
          >
            <router-link
              v-if="row[side]"
              :to="'/person/' + row[side].id"
              class="relation-table__link"
              :class="{ 'relation-table__link--chip': compact }"
              :title="row[side].name"
            >
              {{ row[side].name }}
            </router-link>
            <small v-if="row[side] && row[side + 'Mother']" class="relation-table__mother">
              {{ t('relation.motherNote', { name: displayName(row[side + 'Mother']) }) }}
            </small>
          </td>
        </tr>
      </template>
    </tbody>
  </table>
</template>

<script setup>
/**
 * Generation table for two related people («по коленам»).
 * `common`: the common ancestor row across both lines, then one row per
 * generation down to the deeper of the two; a line that ended leaves its
 * cell empty. `ancestor`: one line, from the ancestor down to the other
 * person. The two people's cells are highlighted. Generation numbers only
 * with `showGen` (both lines reach the root), else «—».
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { displayName } from '../../utils/lineage'

const props = defineProps({
  /** Relation from computeRelation, of kind 'common' or 'ancestor'. */
  relation: { type: Object, required: true },
  nameA: { type: String, required: true },
  nameB: { type: String, required: true },
  showGen: { type: Boolean, default: false },
  aId: { type: Number, required: true },
  bId: { type: Number, required: true },
  /** Phone layout (board RelationPhone): chips, the ancestor row shows only the name. */
  compact: { type: Boolean, default: false },
})

const { t } = useI18n()

const single = computed(() => props.relation.kind === 'ancestor')
/** The one line of an `ancestor` table is the descendant's. */
const descendantName = computed(() => (props.relation.ancestor === 'a' ? props.nameB : props.nameA))

function genLabel(gen) {
  return props.showGen ? String(gen) : '—'
}

/**
 * Branch mother of the son shown in a single-line row. The first row is the
 * ancestor himself: his mother is above the table, so no note.
 */
function motherOf(row, side, single) {
  if (single && row.gen === props.relation.rows[0].gen) return null
  return row[side + 'Mother'] ?? null
}

function isHit(person) {
  return person != null && (person.id === props.aId || person.id === props.bId)
}
</script>

<style scoped>
/* Board RelationB: header on --bg-2, rows divided by --line, the common
   ancestor row filled across the whole table. The wrapper in RelationPage
   draws the outer frame. */
.relation-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 15px;
}
.relation-table__gen-col { width: 120px; }

.relation-table th,
.relation-table td {
  padding: 8px 10px;
  text-align: left;
  vertical-align: middle;
}

thead th {
  padding: 12px 20px 12px 10px;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
  font-size: 13px;
  font-weight: 400;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
thead th:first-child,
tbody th { padding-left: 20px; }

tbody tr + tr { border-top: 1px solid var(--line); }

.relation-table__gen {
  font-variant-numeric: tabular-nums;
}
tbody .relation-table__gen {
  font-size: 14px;
  font-weight: 400;
  color: var(--text-2);
}

.relation-table__link {
  display: inline-block;
  max-width: 100%;
  vertical-align: middle;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 6px 12px;
  border-radius: 16px;
  background: var(--bg-2);
  color: var(--text);
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}
.relation-table__mother {
  display: block;
  padding: 2px 12px 0;
  font-size: 12px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.relation-table__link:hover {
  background: var(--node-branch-bg);
  color: var(--node-branch-text);
}

/* the two people */
.relation-table__cell--hit .relation-table__link,
.relation-table__cell--hit .relation-table__link:hover {
  background: var(--accent);
  color: var(--accent-contrast);
  font-weight: 700;
}

/* the common ancestor, filled across both lines */
.relation-table__row--ancestor {
  background: var(--node-branch-bg);
  color: var(--node-branch-text);
}
.relation-table__row--ancestor .relation-table__gen {
  color: var(--node-branch-text);
}
.relation-table__ancestor-text {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 700;
  color: var(--node-branch-text);
}
.relation-table__row--ancestor .relation-table__link,
.relation-table__row--ancestor .relation-table__link:hover {
  padding: 0;
  background: transparent;
  color: inherit;
  font-size: inherit;
  font-weight: inherit;
  line-height: inherit;
}
.relation-table__row--ancestor .relation-table__link:hover { text-decoration: underline; }

/* Board RelationPhone: no header (kept for screen readers), narrow number column. */
@media (max-width: 640px) {
  .relation-table { font-size: 14px; }
  .relation-table__gen-col { width: 36px; }
  thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .relation-table th,
  .relation-table td { padding: 6px 4px; }
  tbody th,
  thead th:first-child { padding-left: 8px; }
  tbody .relation-table__gen { font-size: 11px; text-align: right; }
  .relation-table__link { display: block; padding: 6px 8px; font-size: 12px; border-radius: 12px; }
  .relation-table__ancestor-text { text-align: center; }
  .relation-table__link--chip {
    background: var(--node-branch-bg);
    color: var(--node-branch-text);
    font-weight: 500;
  }
  .relation-table__cell--hit .relation-table__link--chip,
  .relation-table__cell--hit .relation-table__link--chip:hover {
    background: var(--accent);
    color: var(--accent-contrast);
    font-weight: 700;
  }
}
</style>
