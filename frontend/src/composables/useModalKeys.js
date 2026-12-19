import { onBeforeUnmount, watch } from 'vue'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Keyboard for a modal panel, handled on `document` while `isOpen()` is true,
 * so it works wherever focus is (even after it left the panel):
 * - Esc calls `onClose`;
 * - Tab / Shift+Tab cycle through the panel's controls, wrapping both ways,
 *   and pull focus back in from outside (or from the panel itself).
 *
 * @param {import('vue').Ref<HTMLElement|null>} panelRef
 * @param {() => boolean} isOpen
 * @param {() => void} onClose
 */
export function useModalKeys(panelRef, isOpen, onClose) {
  function onKeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab') return
    const panel = panelRef.value
    if (!panel) return
    const els = [...panel.querySelectorAll(FOCUSABLE)]
    if (!els.length) {
      e.preventDefault()
      return
    }
    const i = els.indexOf(document.activeElement)
    if (e.shiftKey) {
      if (i <= 0) {
        e.preventDefault()
        els[els.length - 1].focus()
      }
    } else if (i === -1 || i === els.length - 1) {
      e.preventDefault()
      els[0].focus()
    }
  }

  const stop = () => document.removeEventListener('keydown', onKeydown)
  watch(
    isOpen,
    (open) => {
      stop()
      if (open) document.addEventListener('keydown', onKeydown)
    },
    { immediate: true },
  )
  onBeforeUnmount(stop)
}
