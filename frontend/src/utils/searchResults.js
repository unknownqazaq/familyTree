/**
 * searchResults.js
 *
 * Pure helpers over a search answer (`GET /persons/search`): each result is a
 * person with `father: {id, name, alt_name} | null`, `generation`, `path`.
 * Older backends send no `father`; such results are left out of both helpers.
 */

/**
 * How many results each father has, most frequent first, then by name.
 * @param {Array<{father?: {name: string}|null}>|null|undefined} results
 * @returns {{ name: string, count: number }[]}
 */
export function fatherTally(results) {
  const counts = new Map()
  for (const r of results || []) {
    const name = r?.father?.name
    if (!name) continue
    counts.set(name, (counts.get(name) || 0) + 1)
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'kk'))
}

/**
 * Ids of results that share their name and their father (by id) with another
 * result: likely the same person entered twice. No father never counts.
 * @param {Array<{id: number, name?: string, father?: {id: number}|null}>|null|undefined} results
 * @returns {Set<number>}
 */
export function duplicateIds(results) {
  const groups = new Map()
  for (const r of results || []) {
    const fid = r?.father?.id
    if (fid == null) continue
    const key = `${fid}\u0000${(r.name || '').trim()}`
    const ids = groups.get(key)
    if (ids) ids.push(r.id)
    else groups.set(key, [r.id])
  }
  const out = new Set()
  for (const ids of groups.values()) if (ids.length > 1) ids.forEach((id) => out.add(id))
  return out
}
