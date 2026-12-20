<template>
  <p v-if="store.zhuzFailed" class="branches__note" role="alert">
    {{ t('search.zhuzFailed') }}
    <button type="button" class="branches__retry" @click="emit('reload')">{{ t('tree.retry') }}</button>
  </p>
  <section v-else-if="store.zhuzList.length" ref="root" class="branches" aria-labelledby="branches-title">
    <h3 id="branches-title" class="branches__title">{{ t('search.branches') }}</h3>
    <div class="branches__zhuz">
      <button
        v-for="z in store.zhuzList"
        :key="z.id"
        type="button"
        :class="['zhuz', { 'is-active': z.id === store.zhuzId }]"
        :aria-pressed="String(z.id === store.zhuzId)"
        @click="emit('zhuz', z.id === store.zhuzId ? null : z.id)"
      >
        <span class="zhuz__name">{{ displayName(z) }}</span>
        <span v-if="typeof z.children_count === 'number'" class="zhuz__count">
          {{ z.children_count ? t('search.rusN', { n: z.children_count }) : t('search.branchEmpty') }}
        </span>
      </button>
    </div>

    <div v-if="zhuz" class="branches__rus" aria-live="polite">
      <p v-if="store.ruStatus === 'loading'" class="branches__note">{{ t('common.loading') }}</p>
      <p v-else-if="store.ruStatus === 'error'" class="branches__note" role="alert">
        {{ t('search.rusFailed') }}
        <button type="button" class="branches__retry" @click="retryRus">{{ t('tree.retry') }}</button>
      </p>
      <template v-else>
        <p v-if="store.ruList.length" class="branches__note">{{ t('search.pickRu') }}</p>
        <!-- a count without a list: the clans are recorded under a wife -->
        <p v-else-if="!zhuz.children_count" class="branches__note">{{ t('search.noRus', { name: displayName(zhuz) }) }}</p>
        <div class="branches__chips">
          <router-link v-for="r in store.ruList" :key="r.id" :to="`/tree/${r.id}`" :class="['ru', { 'is-active': r.id === store.ruId }]">
            {{ displayName(r) }}
          </router-link>
          <router-link :to="`/tree/${zhuz.id}`" class="ru ru--all">{{ t('search.openBranch', { name: displayName(zhuz) }) }}</router-link>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup>
/**
 * The search window before anything is typed: the zhuz, and the rus of the
 * chosen one, each opening in the tree. Shares the filters with the fields.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSearchStore } from '../../stores/search'
import { displayName } from '../../utils/lineage'

const emit = defineEmits(['zhuz', 'reload'])
const store = useSearchStore()
const { t } = useI18n()

const zhuz = computed(() => store.zhuzList.find((z) => z.id === store.zhuzId) || null)

const root = ref(null)
/** The retry button goes away once pressed: keep the focus in the block. */
function retryRus() {
  emit('zhuz', zhuz.value.id)
  root.value?.querySelector('.zhuz.is-active')?.focus()
}
</script>

<style scoped>
.branches { display: flex; flex-direction: column; gap: 12px; flex-shrink: 0; }
.branches__title { margin: 0; font-size: 14px; font-weight: 600; color: var(--text-2); }
.branches__zhuz { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.zhuz {
  display: flex; flex-direction: column; gap: 2px;
  padding: 14px 16px; text-align: left;
  border: 1px solid var(--line); border-radius: 12px;
  background: var(--bg); color: var(--text);
  font: inherit; cursor: pointer;
}
.zhuz:hover { background: var(--bg-2); }
.zhuz.is-active { border-color: var(--accent); background: var(--node-branch-bg); color: var(--node-branch-text); }
.zhuz__name { font-size: 16px; font-weight: 700; }
.zhuz__count { font-size: 12px; color: var(--text-3); }
.zhuz.is-active .zhuz__count { color: inherit; }
.branches__note { margin: 0 0 8px; font-size: 13px; color: var(--text-2); }
.branches__retry { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-weight: 600; cursor: pointer; text-decoration: underline; }
.branches__chips { display: flex; flex-wrap: wrap; gap: 8px; }
.ru {
  padding: 8px 14px;
  border: 1px solid var(--line); border-radius: 999px;
  background: var(--bg); color: var(--text); font-size: 14px; font-weight: 500;
}
.ru:hover { background: var(--bg-2); color: var(--text); }
.ru.is-active { border-color: var(--accent); }
.ru--all, .ru--all:hover { border-color: transparent; color: var(--accent); }
</style>
