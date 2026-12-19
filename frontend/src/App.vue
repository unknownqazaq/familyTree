<template>
  <div class="app-layout">
    <NavBar />
    <main class="main-content">
      <RouterView v-slot="{ Component }">
        <Transition name="page" mode="out-in">
          <component :is="Component" />
        </Transition>
      </RouterView>
    </main>
    <AppFooter />
  </div>
</template>

<script setup>
import { useTheme } from './composables/useTheme'
import NavBar from './components/NavBar.vue'
import AppFooter from './components/AppFooter.vue'

useTheme()
</script>
