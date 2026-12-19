<template>
  <div class="path-page">
    <h1>{{ t('nav.path') }}</h1>

    <form class="card path-form" @submit.prevent="findPath">
      <div class="field">
        <label>{{ t('search.pathLabel') }}</label>
        <SearchBar :placeholder="t('search.fromPlaceholder')" @select="onFromSelect" />
      </div>
      <div class="field">
        <SearchBar :placeholder="t('search.toPlaceholder')" @select="onToSelect" />
      </div>
      <button type="submit" class="btn btn-primary">{{ t('tree.findPath') }}</button>
      <p v-if="pathError" class="error-msg" role="alert">{{ pathError }}</p>
    </form>

    <div v-if="treeStore.pathResult" class="card path-result">
      <PathView :path="treeStore.pathResult" @node-click="openInTree" />
    </div>
  </div>
</template>

<script setup>
import { ref, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useTreeStore } from '../stores/tree'
import PathView from '../components/PathView.vue'
import SearchBar from '../components/SearchBar.vue'

const treeStore = useTreeStore()
const router = useRouter()
const { t } = useI18n()

const pathFrom = ref(null)
const pathTo = ref(null)
const pathError = ref('')

function onFromSelect(person) {
  pathFrom.value = person
  pathError.value = ''
}

function onToSelect(person) {
  pathTo.value = person
  pathError.value = ''
}

async function findPath() {
  if (!pathFrom.value || !pathTo.value) {
    pathError.value = t('tree.pathSelectBoth')
    return
  }
  pathError.value = ''
  await treeStore.findPath(pathFrom.value.id, pathTo.value.id)
}

function openInTree(id) {
  router.push('/tree/' + id)
}

onUnmounted(() => {
  treeStore.pathResult = null
})
</script>

<style scoped>
.path-page {
  max-width: 720px;
  margin: 0 auto;
  display: grid;
  gap: 16px;
}

.path-page h1 {
  font-family: var(--font);
  color: var(--text);
  font-size: 24px;
}

.path-form {
  position: relative;
  z-index: 10;
  overflow: visible;
}

.path-form .btn {
  width: 100%;
}

.path-result :deep(.path-view) {
  margin: 0;
}
</style>
