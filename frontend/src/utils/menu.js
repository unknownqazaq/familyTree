// Drawer menu items. Theme, login/register and logout are rendered by AppDrawer itself.
export function buildMenuItems({ isAuthenticated = false, isStaff = false, isAdmin = false } = {}) {
  const items = [
    { key: 'tree', to: '/tree', labelKey: 'nav.tree' },
    { key: 'relation', to: '/relation', labelKey: 'nav.path' },
  ]
  if (isAuthenticated) {
    items.push({ key: 'add', to: '/person/new', labelKey: 'nav.addPerson' })
    items.push({ key: 'requests', to: '/requests', labelKey: 'nav.requests' })
  }
  if (isStaff) items.push({ key: 'moderation', to: '/moderation', labelKey: 'nav.moderation' })
  if (isAdmin) items.push({ key: 'admin', to: '/admin', labelKey: 'nav.admin' })
  if (isAuthenticated) items.push({ key: 'settings', to: '/settings', labelKey: 'nav.settings' })
  items.push({ key: 'about', to: '/about', labelKey: 'nav.about' })
  return items
}
