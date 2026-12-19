import { describe, it, expect } from 'vitest'
import { buildMenuItems } from '../utils/menu.js'

const keys = (s) => buildMenuItems(s).map((i) => i.key)

describe('buildMenuItems', () => {
  it('guest', () => {
    expect(keys({ isAuthenticated: false, isStaff: false, isAdmin: false })).toEqual(['tree', 'path', 'about'])
  })
  it('user', () => {
    expect(keys({ isAuthenticated: true, isStaff: false, isAdmin: false })).toEqual(['tree', 'path', 'add', 'settings', 'about'])
  })
  it('staff', () => {
    expect(keys({ isAuthenticated: true, isStaff: true, isAdmin: false })).toEqual(['tree', 'path', 'add', 'moderation', 'settings', 'about'])
  })
  it('admin', () => {
    expect(keys({ isAuthenticated: true, isStaff: true, isAdmin: true })).toEqual(['tree', 'path', 'add', 'moderation', 'admin', 'settings', 'about'])
  })
  it('items carry to and labelKey', () => {
    expect(buildMenuItems({ isAuthenticated: false })[1]).toEqual({ key: 'path', to: '/path', labelKey: 'nav.path' })
  })
})
