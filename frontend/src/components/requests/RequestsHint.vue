<template>
  <i18n-t :keypath="keypath" tag="span" scope="global">
    <template #mine><router-link :to="{ name: 'my-requests' }" class="requests-hint__link">{{ t('nav.requests') }}</router-link></template>
  </i18n-t>
</template>

<script setup>
/** A sentence with {mine} in it: the link to «Мои заявки». */
import { useI18n } from 'vue-i18n'

defineProps({ keypath: { type: String, required: true } })
const { t } = useI18n()
</script>

<style scoped>
/* The padding makes the target larger than the line; a toast lets the clicks through. */
.requests-hint__link { padding: 11px 0; color: inherit; text-decoration: underline; pointer-events: auto; }
</style>
