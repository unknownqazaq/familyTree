<template>
  <div class="app-layout">
    <AppHeader />
    <AppDrawer />
    <SearchOverlay />
    <main class="main-content" :class="{ 'main-content--fullscreen': route.meta.fullscreen, 'main-content--paper': route.meta.paper }">
      <RouterView v-slot="{ Component }">
        <Transition name="page" mode="out-in">
          <component :is="Component" />
        </Transition>
      </RouterView>
    </main>
    <AppFooter v-if="!route.meta.fullscreen" />
  </div>
</template>

<script setup>
import { useRoute } from 'vue-router'
import { useTheme } from './composables/useTheme'
import AppHeader from './components/shell/AppHeader.vue'
import AppDrawer from './components/shell/AppDrawer.vue'
import SearchOverlay from './components/shell/SearchOverlay.vue'
import AppFooter from './components/AppFooter.vue'

const route = useRoute()
useTheme()
</script>
