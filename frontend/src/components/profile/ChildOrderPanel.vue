<template>
  <div class="order">
    <div class="order__scrim" @click="close"></div>
    <section
      ref="panel"
      class="order__panel"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
    >
      <h2 :id="titleId" class="order__title">{{ t('profile.childOrder') }}</h2>
      <p class="order__parent">{{ parent.name }}</p>
      <p class="order__hint">{{ t('order.hint') }}</p>

      <div v-for="(g, gi) in lists" :key="g.parentId" class="order__group">
        <h3 v-if="g.title" class="order__group-title">{{ g.title }}</h3>
        <ol class="order__list" :aria-label="g.title || parent.name">
          <li v-for="(c, i) in g.items" :key="c.id" class="order__row" :data-row="`${gi}-${c.id}`">
            <span class="order__num" aria-hidden="true">{{ i + 1 }}</span>
            <span :id="`${uid}-${gi}-${c.id}`" class="order__name">{{ c.name }}</span>
            <span v-if="c.id === firstWifeId(g)" class="order__tag">{{ t('order.baibishe') }}</span>
            <button
              type="button"
              class="order__move"
              data-dir="up"
              :aria-label="t('profile.moveUp')"
              :aria-describedby="`${uid}-${gi}-${c.id}`"
              :disabled="saving || i === 0"
              @click="move(gi, i, -1)"
            >↑</button>
            <button
              type="button"
              class="order__move"
              data-dir="down"
              :aria-label="t('profile.moveDown')"
              :aria-describedby="`${uid}-${gi}-${c.id}`"
              :disabled="saving || i === g.items.length - 1"
              @click="move(gi, i, 1)"
            >↓</button>
          </li>
        </ol>
      </div>

      <p v-if="failed" class="order__error" role="alert">
        <span>{{ t('profile.orderFailed') }}</span>
        <button type="button" class="order__retry" :disabled="saving" @click="save">{{ t('tree.retry') }}</button>
      </p>

      <div class="order__actions">
        <button type="button" class="btn btn-primary order__save" :disabled="saving" @click="save">
          {{ saving ? t('common.saving') : t('profile.saveOrder') }}
        </button>
        <button type="button" class="btn btn-ghost order__cancel" @click="close">{{ t('common.cancel') }}</button>
      </div>
    </section>
  </div>
</template>

<script setup>
/**
 * «Порядок детей»: reorder children with ↑/↓ (eldest first) and save.
 * `groups` is a snapshot taken when the panel opens: each list is sent to
 * PUT /persons/{parentId}/children/order, and only lists that differ from what
 * was last saved are sent — so after a partial failure a retry resends only
 * the unsaved ones. Emits `close` with `{ saved }` (whether anything was
 * saved, so the page can reload what it shows) on success, Esc or «Отмена».
 */
import { nextTick, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTreeStore } from '../../stores/tree'
import { useModalKeys } from '../../composables/useModalKeys'
import { isWife } from '../../utils/lineage'

const props = defineProps({
  /** The person whose children are ordered (shown in the heading). */
  parent: { type: Object, required: true },
  /** @type {{ title: string|null, parentId: number, children: object[] }[]} */
  groups: { type: Array, required: true },
})
const emit = defineEmits(['close'])

const { t } = useI18n()
const treeStore = useTreeStore()
const uid = `order-${useId()}`
const titleId = `${uid}-title`

const panel = ref(null)
const saving = ref(false)
const failed = ref(false)
let anySaved = false

/** `saved`: the ids as the server last has them (what the panel opened with, then each successful save). */
const lists = ref(
  props.groups.map((g) => ({
    title: g.title,
    parentId: g.parentId,
    items: [...g.children],
    saved: g.children.map((c) => c.id),
  })),
)

/** The senior wife (бәйбіше): the first wife in the list; follows reordering. */
const firstWifeId = (g) => g.items.find(isWife)?.id
const idsOf = (g) => g.items.map((c) => c.id)
const changed = (g) => idsOf(g).join(',') !== g.saved.join(',')

async function move(gi, i, dir) {
  const items = lists.value[gi].items
  const j = i + dir
  if (j < 0 || j >= items.length) return
  const moved = items[i]
  items.splice(i, 1)
  items.splice(j, 0, moved)
  // Keep focus on the moved row: same button, or the other one at an edge.
  await nextTick()
  const row = panel.value?.querySelector(`[data-row="${gi}-${moved.id}"]`)
  const same = row?.querySelector(`[data-dir="${dir < 0 ? 'up' : 'down'}"]`)
  const other = row?.querySelector(`[data-dir="${dir < 0 ? 'down' : 'up'}"]`)
  ;(same && !same.disabled ? same : other)?.focus()
}

async function save() {
  if (saving.value) return
  const pending = lists.value.filter(changed)
  if (!pending.length) {
    close()
    return
  }
  saving.value = true
  failed.value = false
  let ok = true
  for (const g of pending) {
    const ids = idsOf(g)
    if (await treeStore.saveChildOrder(g.parentId, ids)) {
      g.saved = ids
      anySaved = true
    } else {
      ok = false
    }
  }
  saving.value = false
  if (ok) close()
  else failed.value = true
}

function close() {
  emit('close', { saved: anySaved })
}

useModalKeys(panel, () => true, close)

onMounted(() => panel.value?.focus())
</script>

<style scoped>
.order {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: 8vh 16px 24px;
}
.order__scrim {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
}
.order__panel {
  position: relative;
  width: min(440px, 100%);
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-2);
}
.order__panel:focus { outline: none; }
.order__title { font-size: 18px; }
.order__parent {
  margin-top: -6px;
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.order__hint {
  font-size: 13px;
  color: var(--text-2);
}
.order__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 6px;
}
.order__group-title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-2);
}
.order__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.order__row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--bg);
}
.order__num {
  width: 22px;
  flex: none;
  text-align: right;
  font-size: 12px;
  color: var(--text-2);
}
.order__name {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.order__tag {
  font-size: 12px;
  color: var(--text-2);
}
.order__move {
  width: 36px;
  height: 36px;
  flex: none;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  cursor: pointer;
  box-shadow: none;
}
.order__move:hover:not(:disabled) { background: var(--bg-2); transform: none; }
.order__move:disabled {
  color: var(--line);
  cursor: default;
}
.order__error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 14px;
  color: var(--danger);
}
.order__retry {
  padding: 2px 8px;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--accent);
  font: 500 14px var(--font);
  cursor: pointer;
  box-shadow: none;
}
.order__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 8px;
}
</style>
