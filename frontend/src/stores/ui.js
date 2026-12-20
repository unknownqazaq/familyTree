import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useUiStore = defineStore('ui', () => {
  const drawerOpen = ref(false)
  const searchOpen = ref(false)
  /** @type {import('vue').Ref<Array<{id:number|'collapsed', name:string}>>} */
  const breadcrumb = ref([])
  /** Generation of the selected person (0 = unknown, e.g. a wife); shown in the phone crumb strip. */
  const generation = ref(0)

  function openSearch() { searchOpen.value = true }
  function closeSearch() { searchOpen.value = false }
  function toggleDrawer() { drawerOpen.value = !drawerOpen.value }
  function setBreadcrumb(items) { breadcrumb.value = Array.isArray(items) ? items : [] }

  return { drawerOpen, searchOpen, breadcrumb, generation, openSearch, closeSearch, toggleDrawer, setBreadcrumb }
})
