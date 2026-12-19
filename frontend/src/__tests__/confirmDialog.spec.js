import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import ConfirmDialog from '../components/ui/ConfirmDialog.vue'

const i18n = () => createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })

let wrapper
function mountDialog(props = {}, slots = {}) {
  wrapper = mount(ConfirmDialog, {
    props: { open: true, title: 'Delete record?', message: 'It goes away.', confirmLabel: 'Delete', danger: true, ...props },
    slots,
    global: { plugins: [i18n()], stubs: { teleport: true } },
    attachTo: document.body,
  })
  return wrapper
}

const buttons = (w) => w.findAll('.confirm-actions button')
const cancelBtn = (w) => buttons(w)[0]
const confirmBtn = (w) => buttons(w)[1]

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('ConfirmDialog', () => {
  it('renders nothing while closed', () => {
    const w = mountDialog({ open: false })
    expect(w.find('[role="dialog"]').exists()).toBe(false)
  })

  it('is a labelled modal dialog with title, message and slot content', () => {
    const w = mountDialog({}, { default: '<p class="err">Boom</p>' })
    const dialog = w.find('[role="dialog"]')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(w.find(`#${dialog.attributes('aria-labelledby')}`).text()).toBe('Delete record?')
    expect(w.find(`#${dialog.attributes('aria-describedby')}`).text()).toBe('It goes away.')
    expect(w.find('.err').text()).toBe('Boom')
    expect(cancelBtn(w).text()).toBe('Cancel')
    expect(confirmBtn(w).text()).toBe('Delete')
    expect(confirmBtn(w).classes()).toContain('btn-danger')
  })

  it('focuses «Cancel» when it opens and returns focus to the opener when it closes', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const w = mountDialog({ open: false })
    await w.setProps({ open: true })
    await nextTick()
    expect(document.activeElement).toBe(cancelBtn(w).element)

    await w.setProps({ open: false })
    await nextTick()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('Esc cancels', async () => {
    const w = mountDialog()
    await nextTick()
    await cancelBtn(w).trigger('keydown', { key: 'Escape' })
    expect(w.emitted('cancel')).toHaveLength(1)
    expect(w.emitted('confirm')).toBeUndefined()
  })

  it('the cancel button and the scrim cancel, the confirm button confirms', async () => {
    const w = mountDialog()
    await cancelBtn(w).trigger('click')
    await w.find('.confirm-scrim').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(2)
    await confirmBtn(w).trigger('click')
    expect(w.emitted('confirm')).toHaveLength(1)
  })

  it('while busy: buttons disabled, Esc and scrim do nothing', async () => {
    const w = mountDialog({ busy: true })
    expect(cancelBtn(w).attributes('disabled')).toBeDefined()
    expect(confirmBtn(w).attributes('disabled')).toBeDefined()
    await w.find('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    await w.find('.confirm-scrim').trigger('click')
    expect(w.emitted('cancel')).toBeUndefined()
  })

  it('puts focus back on «Cancel» when busy ends and focus was lost (disabled confirm)', async () => {
    const w = mountDialog()
    await nextTick()
    confirmBtn(w).element.focus()
    await w.setProps({ busy: true })
    // A disabled button drops focus in browsers; emulate that.
    confirmBtn(w).element.blur()
    document.body.focus()
    await w.setProps({ busy: false })
    await nextTick()
    expect(document.activeElement).toBe(cancelBtn(w).element)
  })

  it('leaves focus alone when busy ends and focus is still inside', async () => {
    // Real Teleport here: the teleport stub re-creates its children on re-render.
    wrapper = mount(ConfirmDialog, {
      props: { open: true, title: 'T', message: 'M', confirmLabel: 'Delete' },
      global: { plugins: [i18n()] },
      attachTo: document.body,
    })
    await nextTick()
    await wrapper.setProps({ busy: true })
    const panel = document.body.querySelector('[role="dialog"]')
    panel.setAttribute('tabindex', '-1')
    panel.focus()
    await wrapper.setProps({ busy: false })
    await nextTick()
    expect(document.body.querySelector('[role="dialog"]')).toBe(panel)
    expect(document.activeElement).toBe(panel)
  })

  it('traps Tab between its buttons', async () => {
    const w = mountDialog()
    await nextTick()
    confirmBtn(w).element.focus()
    await w.find('[role="dialog"]').trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(cancelBtn(w).element)
    await w.find('[role="dialog"]').trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(confirmBtn(w).element)
  })
})
