/**
 * Wrap an api.get mock so it also answers GET /persons/:id/ancestors the way
 * the server does: the person, then each parent, built from the mock's own
 * /persons/:id answers (their overrides, delays and failures still apply).
 * The person failing rejects as GET /persons/:id would; a failing ancestor
 * ends the chain with `stop: { id, status }` (no status: 500).
 */
export function withAncestors(get) {
  return async (url, ...rest) => {
    const m = typeof url === 'string' ? url.match(/^\/persons\/(\d+)\/ancestors$/) : null
    if (!m) return get(url, ...rest)
    const { data: first } = await get(`/persons/${m[1]}`)
    const persons = [first]
    const seen = new Set([first.id])
    let parent = first.parent_id
    while (parent != null && !seen.has(parent)) {
      seen.add(parent)
      try {
        const { data } = await get(`/persons/${parent}`)
        persons.push(data)
        parent = data.parent_id
      } catch (e) {
        return { data: { persons, stop: { id: parent, status: e?.response?.status ?? 500 } } }
      }
    }
    return { data: { persons, stop: null } }
  }
}
