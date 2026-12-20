import { describe, expect, it } from 'vitest'
import { canAddChild, canDeletePerson, deleteNeedsReview, canEditPerson, visibilityBadge } from '../utils/permissions.js'

describe('visibilityBadge', () => {
  it('is null for public published', () => {
    expect(visibilityBadge({ access: 'public', status: 'published' })).toBeNull()
  })
  it('maps pending, rejected and private', () => {
    expect(visibilityBadge({ access: 'public', status: 'pending' })).toBe('pending')
    expect(visibilityBadge({ access: 'public', status: 'rejected' })).toBe('rejected')
    expect(visibilityBadge({ access: 'private', status: 'published' })).toBe('private')
  })
  it('status takes precedence over access', () => {
    expect(visibilityBadge({ access: 'private', status: 'pending' })).toBe('pending')
    expect(visibilityBadge({ access: 'private', status: 'rejected' })).toBe('rejected')
  })
  it('is null for a missing person', () => {
    expect(visibilityBadge(null)).toBeNull()
  })
})

describe('canEditPerson / canDeletePerson', () => {
  const person = { id: 5, created_by: 10 }
  const owner = { id: 10, role: 'user' }
  const other = { id: 11, role: 'user' }
  const staff = { id: 12, role: 'staff' }
  const admin = { id: 13, role: 'admin' }

  it('edit: creator, staff, admin', () => {
    expect(canEditPerson(person, owner)).toBe(true)
    expect(canEditPerson(person, staff)).toBe(true)
    expect(canEditPerson(person, admin)).toBe(true)
  })
  it('edit: not a stranger, not anonymous', () => {
    expect(canEditPerson(person, other)).toBe(false)
    expect(canEditPerson(person, null)).toBe(false)
    expect(canEditPerson(null, owner)).toBe(false)
  })
  it('delete: creator and admin only', () => {
    expect(canDeletePerson(person, owner)).toBe(true)
    expect(canDeletePerson(person, admin)).toBe(true)
    expect(canDeletePerson(person, staff)).toBe(false)
    expect(canDeletePerson(person, other)).toBe(false)
    expect(canDeletePerson(person, null)).toBe(false)
  })
  it('deleting a public record needs a moderator, unless one is asking', () => {
    const live = { ...person, access: 'public', status: 'published' }
    expect(deleteNeedsReview(live, owner)).toBe(true)
    expect(deleteNeedsReview(live, admin)).toBe(false)
    expect(deleteNeedsReview({ ...live, status: 'pending' }, owner)).toBe(false)
    expect(deleteNeedsReview({ ...live, access: 'private' }, owner)).toBe(false)
    expect(deleteNeedsReview({ ...live, access: 'private', delete_needs_review: true }, owner)).toBe(true)
  })
  it('delete: nobody, not even admin, when the record has no creator (backend refuses)', () => {
    expect(canDeletePerson({ id: 5, created_by: null }, admin)).toBe(false)
    expect(canDeletePerson({ id: 5 }, admin)).toBe(false)
  })
})

describe('canAddChild', () => {
  it('requires authentication', () => {
    expect(canAddChild(true)).toBe(true)
    expect(canAddChild(false)).toBe(false)
  })
})
