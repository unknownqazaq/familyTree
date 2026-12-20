import { describe, it, expect } from 'vitest'
import { buildMenuItems } from '../utils/menu.js'

const keys = (s) => buildMenuItems(s).map((i) => i.key)

describe('buildMenuItems', () => {
  it('guest', () => {
    expect(keys({ isAuthenticated: false, isStaff: false, isAdmin: false })).toEqual(['tree', 'relation', 'about'])
  })
  it('user', () => {
    expect(keys({ isAuthenticated: true, isStaff: false, isAdmin: false })).toEqual(['tree', 'relation', 'add', 'requests', 'settings', 'about'])
  })
  it('staff', () => {
    expect(keys({ isAuthenticated: true, isStaff: true, isAdmin: false })).toEqual(['tree', 'relation', 'add', 'requests', 'moderation', 'settings', 'about'])
  })
  it('admin', () => {
    expect(keys({ isAuthenticated: true, isStaff: true, isAdmin: true })).toEqual(['tree', 'relation', 'add', 'requests', 'moderation', 'admin', 'settings', 'about'])
  })
  it('menu has relation instead of path', () => {
    expect(buildMenuItems({ isAuthenticated: false })[1]).toEqual({ key: 'relation', to: '/relation', labelKey: 'nav.path' })
  })
})
