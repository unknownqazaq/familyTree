<template>
  <router-link :to="to" target="_blank" rel="noopener"><slot /><span class="sr-only"> ({{ t('common.newTab') }})</span></router-link>
</template>

<script setup>
/** A link away from a page with something typed on it: the page stays as it is. */
import { useI18n } from 'vue-i18n'

defineProps({ to: { type: String, required: true } })
const { t } = useI18n()
</script>
