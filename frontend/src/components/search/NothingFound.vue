<template>
  <div class="nothing">
    <p class="nothing__title" role="status">{{ t('search.noResults') }}<template v-if="asked">: {{ asked }}</template></p>
    <p class="nothing__hint">{{ t('search.lettersHint') }}</p>
    <div v-if="filtered || auth.isAuthenticated" class="nothing__actions">
      <button v-if="filtered" type="button" class="btn btn-ghost" @click="emit('reset')">{{ t('search.resetFilters') }}</button>
      <router-link v-if="auth.isAuthenticated" to="/person/new" class="btn btn-ghost">{{ t('common.addPerson') }}</router-link>
    </div>
  </div>
</template>

<script setup>
/** An empty answer: what was asked, and what to try next. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../../stores/auth'
import { useSearchStore } from '../../stores/search'
import { displayName } from '../../utils/lineage'

const emit = defineEmits(['reset'])
const store = useSearchStore()
const auth = useAuthStore()
const { t } = useI18n()

const filtered = computed(() => !!store.zhuzId)
const asked = computed(() => {
  if (!store.resultsFor) return ''
  const p = JSON.parse(store.resultsFor) // the question this answer belongs to
  const find = (list, id) => displayName(list.find((x) => x.id === id))
  return [
    p.q && `«${p.q}»`,
    p.father && t('search.askedFather', { name: p.father }),
    p.zhuz_id && find(store.zhuzList, p.zhuz_id),
    p.ru_id && find(store.ruList, p.ru_id),
  ].filter(Boolean).join(' · ')
})
</script>

<style scoped>
.nothing { display: flex; flex-direction: column; gap: 10px; flex-shrink: 0; }
.nothing p { margin: 0; }
.nothing__title { font-size: 16px; font-weight: 600; overflow-wrap: anywhere; }
.nothing__hint { font-size: 14px; line-height: 1.5; color: var(--text-2); }
.nothing__actions { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
