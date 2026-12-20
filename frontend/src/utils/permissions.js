/**
 * permissions.js — pure visibility badge and card-permission helpers.
 */

/**
 * Badge for records that are not public+published.
 * @returns {'pending'|'rejected'|'private'|null}
 */
export function visibilityBadge(person) {
  if (!person) return null
  if (person.status === 'pending') return 'pending'
  if (person.status === 'rejected') return 'rejected'
  if (person.access === 'private') return 'private'
  return null
}

const isCreator = (person, user) =>
  !!person && !!user && person.created_by != null && person.created_by === user.id

/** Creator, staff or admin. */
export function canEditPerson(person, user) {
  if (!person || !user) return false
  return isCreator(person, user) || user.role === 'staff' || user.role === 'admin'
}

/** Creator or admin; nobody when the record has no creator (the backend refuses). */
export function canDeletePerson(person, user) {
  if (!person || !user || person.created_by == null) return false
  return isCreator(person, user) || user.role === 'admin'
}

/** Deleting a record that everyone sees is up to the moderators, unless it is one of them. */
export function deleteNeedsReview(person, user) {
  return person?.access === 'public' && person?.status === 'published' && !['staff', 'admin'].includes(user?.role)
}

/** Any signed-in user. */
export function canAddChild(isAuthenticated) {
  return !!isAuthenticated
}
