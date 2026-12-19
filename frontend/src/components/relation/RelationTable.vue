<template>
  <table class="relation-table" :class="{ 'relation-table--single': single }">
    <caption class="sr-only">{{ t('relation.caption') }}</caption>
    <colgroup>
      <col class="relation-table__gen-col" />
      <col />
      <col v-if="!single" />
    </colgroup>
    <thead>
      <tr>
        <th scope="col" class="relation-table__gen relation-table__gen-head" :title="t('relation.colGen')">
          <!-- The column is too narrow for the word (esp. uppercase): a sign on screen, the word for screen readers. -->
          <span aria-hidden="true">{{ t('relation.colGenShort') }}</span>
          <span class="sr-only">{{ t('relation.colGen') }}</span>
        </th>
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
      <tr v-if="relation.kind === 'common'" class="relation-table__lca">
        <th scope="row" class="relation-table__gen">{{ genLabel(relation.lcaGen) }}</th>
        <td colspan="2" class="relation-table__cell">
          <i18n-t keypath="relation.lcaRow" tag="span" scope="global" class="relation-table__lca-text">
            <template #name>
              <router-link :to="'/person/' + relation.lca.id" class="relation-table__link" :title="relation.lca.name">
                {{ relation.lca.name }}
              </router-link>
            </template>
          </i18n-t>
        </td>
      </tr>

      <template v-if="single">
        <tr v-for="row in relation.rows" :key="row.gen" class="relation-table__row">
          <th scope="row" class="relation-table__gen">{{ genLabel(row.gen) }}</th>
          <td class="relation-table__cell" :class="{ 'relation-table__cell--hit': isHit(row.a ?? row.b) }">
            <router-link
              :to="'/person/' + (row.a ?? row.b).id"
              class="relation-table__link"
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
        <tr v-for="row in relation.rows" :key="row.gen" class="relation-table__row">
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
.relation-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 0 4px;
  font-size: 15px;
}

.relation-table__gen-col { width: 84px; }

.relation-table th,
.relation-table td {
  padding: 0;
  text-align: left;
  vertical-align: middle;
}

thead th {
  padding: 0 10px 6px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* A one-character sign: never cut to an ellipsis. */
thead th.relation-table__gen-head {
  text-overflow: clip;
}

.relation-table__gen {
  font-variant-numeric: tabular-nums;
}
tbody .relation-table__gen {
  padding: 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-2);
}

.relation-table__cell {
  padding: 0 4px;
}

.relation-table__link {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-height: 36px;
  line-height: 20px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--text-2);
  font-weight: 500;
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
  background: var(--bg-2);
  color: var(--text);
}

/* the two people */
.relation-table__cell--hit .relation-table__link,
.relation-table__cell--hit .relation-table__link:hover {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-contrast);
  font-weight: 600;
}

/* the common ancestor, across both lines */
.relation-table__lca .relation-table__gen {
  color: var(--accent);
}
.relation-table__lca-text {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  min-width: 0;
  padding: 4px 4px 4px 0;
  overflow: hidden;
  color: var(--text-2);
  white-space: nowrap;
}
.relation-table__lca .relation-table__link {
  flex: 0 1 auto;
  min-width: 0;
  background: var(--node-branch-bg);
  border-color: transparent;
  color: var(--node-branch-text);
  font-weight: 600;
}
.relation-table__lca .relation-table__link:hover {
  background: var(--node-branch-bg);
  border-color: var(--accent);
  color: var(--node-branch-text);
}

@media (max-width: 768px) {
  .relation-table { font-size: 14px; }
  .relation-table__gen-col { width: 44px; }
  thead th { padding: 0 6px 6px; font-size: 12px; letter-spacing: 0.03em; }
  tbody .relation-table__gen { padding: 0 6px; }
  .relation-table__cell { padding: 0 2px; }
  .relation-table__link { padding: 8px 10px; }
}
</style>
