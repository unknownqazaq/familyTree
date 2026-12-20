/**
 * Fold a long breadcrumb path: first `head` items, a gap marker, last `tail` items.
 * Paths up to head + tail + 1 items stay whole (a gap would hide a single item).
 * @param {{id:any,label:string}[]} items
 * @returns {({id:any,label:string}|{gap:true,hidden:number})[]}
 */
export function compactCrumbs(items, head = 3, tail = 2) {
  if (items.length <= head + tail + 1) return items.slice()
  return [...items.slice(0, head), { gap: true, hidden: items.length - head - tail }, ...items.slice(items.length - tail)]
}
