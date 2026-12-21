<template>
  <article class="card request" :aria-labelledby="`${uid}-name`" :aria-busy="busy ? 'true' : undefined">
    <header>
      <div class="request__head">
        <h2 :id="`${uid}-name`" ref="heading" class="request__name" tabindex="-1">{{ t('family.title', { name: item.family_name }) }}</h2>
        <NewTabLink v-if="item.family_id != null" class="request__tree" :to="`/tree/${item.family_id}`">{{ t('moderation.showInTree') }}</NewTabLink>
      </div>
      <p v-if="place" class="request__meta">{{ place }}</p>
      <p v-else-if="item.family_id == null" class="request__meta">{{ t('moderation.request.familyGone') }}</p>
      <p class="request__meta">{{ byline }}</p>
    </header>

    <section v-for="family in families" :key="`${family.id}-${family.name}`" class="request__family">
      <div v-if="isWide" class="request__head">
        <h3 class="request__title">{{ t('family.title', { name: family.name }) }}</h3>
        <NewTabLink v-if="family.id != null && family.id !== item.family_id" class="request__tree" :to="`/tree/${family.id}`">{{ t('moderation.showInTree') }}</NewTabLink>
      </div>
      <ul class="request__rows">
        <li v-for="line in family.lines" :key="line.key" :class="['row', { 'row--blocked': line.blocked }]" :aria-describedby="line.blocked ? `${uid}-${line.id}-notes` : undefined">
          <span class="row__tick">
            <input
              v-if="!line.blocked"
              :id="`${uid}-${line.id}`"
              type="checkbox"
              :checked="picked.has(line.id)"
              :disabled="busy"
              :aria-describedby="hasNotes(line) ? `${uid}-${line.id}-notes` : undefined"
              @change="toggle(line, $event.target.checked)"
            />
            <svg v-else width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" role="img" :aria-label="t('moderation.request.blockedMark')">
              <circle cx="12" cy="12" r="9" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </span>
          <div class="row__body">
            <ChangeLine class="row__change" :line="line" />
            <div v-if="hasNotes(line)" :id="`${uid}-${line.id}-notes`" class="row__notes">
              <p v-if="isNews(line)" class="row__news">{{ t('moderation.request.newsChanged') }}</p>
              <p v-if="line.blocked" class="row__blocked">{{ line.blocked }}</p>
              <p v-for="warning in line.warnings" :key="warning" class="row__warning">{{ warning }}</p>
              <p v-if="line.together" class="row__together">{{ t('moderation.request.together', { names: line.together }) }}</p>
            </div>
            <dl v-if="line.texts.length" class="row__texts">
              <div v-for="text in line.texts" :key="text.label">
                <dt>{{ text.label }}</dt>
                <dd>{{ text.text }}</dd>
              </div>
            </dl>
            <p v-if="line.links.length" class="row__links">
              <NewTabLink v-for="link in line.links" :key="link.to" :to="link.to">{{ link.text }}</NewTabLink>
            </p>
          </div>
          <!-- Covers the row, but for what can be clicked or selected in it. -->
          <label v-if="!line.blocked" :for="`${uid}-${line.id}`" class="row__label"><span class="sr-only">{{ actionText(t, line) }}: {{ line.name }}</span></label>
        </li>
      </ul>
    </section>

    <div v-if="lines.length > FOLD_AT" class="request__fold">
      <p v-if="folded.length" class="request__meta">{{ foldedText }}</p>
      <button type="button" class="btn btn-ghost" :aria-expanded="isUnfolded ? 'true' : 'false'" @click="isUnfolded = !isUnfolded">
        {{ isUnfolded ? t('common.showLess') : t('requests.showAll', { n: lines.length }) }}
      </button>
    </div>

    <!-- Stays on the page while empty, or screen readers miss the first message. -->
    <p class="request__followed" role="status" aria-live="polite">{{ followed }}</p>

    <div class="request__answer">
      <label :for="`${uid}-answer`">{{ t('moderation.request.answer') }}</label>
      <textarea :id="`${uid}-answer`" v-model="note" rows="2" maxlength="500" :aria-describedby="`${uid}-hint`" />
      <p :id="`${uid}-hint`" class="request__hint">{{ t('moderation.request.answerHint') }}</p>
    </div>
    <p v-if="error" class="error-msg request__error" role="alert">{{ error }}</p>

    <div class="request__actions">
      <button type="button" class="btn btn-ghost request__decline" :disabled="busy" @click="decide([])">{{ t('moderation.request.declineAll') }}</button>
      <button type="button" class="btn btn-primary" :disabled="busy || !tickedCount" @click="decide(toAccept(item.items, picked))">
        {{ t('moderation.request.accept', { n: tickedCount, total: lines.length }) }}
      </button>
    </div>
  </article>
</template>

<script setup>
/**
 * A change request as a moderator decides it: all of it, a part, or nothing,
 * with an answer to the author. The ticks follow what needs what, so the card
 * offers no choice that the server refuses, but for a rare loop of moves.
 */
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { userLabel } from '../../utils/moderation'
import { ancestorPath } from '../../utils/personMeta'
import { firstPicks, keepPicks, newsOf, reviewLines, toAccept, toggleTick } from '../../utils/requestReview'
import { actionText, byFamily, sentAt } from '../../utils/requests'
import ChangeLine from '../requests/ChangeLine.vue'
import NewTabLink from '../ui/NewTabLink.vue'

/** More changes than this are folded, as in «Мои заявки». */
const FOLD_AT = 10

const props = defineProps({
  /** A card of GET /api/admin/requests. */
  item: { type: Object, required: true },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
  /** What this card has last emitted as 'draft', to go on from there. */
  draft: { type: Object, default: null },
})
const emit = defineEmits(['decide', 'draft'])
const { t, locale } = useI18n()

const uid = `request-${useId()}`
const heading = ref(null)
const note = ref(props.draft?.note ?? '')
const picked = ref(props.draft?.picked ?? firstPicks(props.item.items))
/** Items unticked only along with another, not by hand: a tick given back to it gives theirs back. */
const along = ref(props.draft?.along ?? new Set())
/** Items that came or changed after the moderator had seen the card. */
const news = ref(props.draft?.news ?? new Set())
/** Lines that were marked when ticked: without the mark they must not fold away from under the hand. */
const looked = ref(props.draft?.looked ?? new Set())
const isUnfolded = ref(props.draft?.isUnfolded ?? false)
/** What a tick has taken along. */
const followed = ref('')

// ─── What is shown ───────────────────────────────────────────────────────────
const place = computed(() => [
  props.item.generation && t('tree.generation', { n: props.item.generation }),
  ancestorPath(props.item.path),
].filter(Boolean).join(' · '))
const byline = computed(() => {
  const who = userLabel(t, props.item.author)
  return [
    who && t('moderation.request.author', { name: who }),
    sentAt(t, locale.value, props.item.created_at),
    props.item.source && t('moderation.request.source', { source: props.item.source }),
  ].filter(Boolean).join(' · ')
})

const lines = computed(() => reviewLines(t, props.item))
const isWide = computed(() => byFamily(lines.value).length > 1)
const isNews = (line) => line.itemIds.some((id) => news.value.has(id))
const isFolded = (line, i) => !isUnfolded.value && i >= FOLD_AT && !isNews(line) && !looked.value.has(line.id)
const folded = computed(() => lines.value.filter(isFolded))
const families = computed(() => byFamily(lines.value.filter((l, i) => !isFolded(l, i))))
const isTicked = (line) => picked.value.has(line.id)
const tickedCount = computed(() => lines.value.filter(isTicked).length)
/** Nobody should accept unawares what is not on the screen. */
const foldedText = computed(() => t('moderation.request.folded', {
  n: folded.value.length,
  picked: folded.value.filter(isTicked).length,
  marked: folded.value.filter((l) => l.blocked || l.warnings.length).length,
}))
const hasNotes = (line) => !!(isNews(line) || line.blocked || line.warnings.length || line.together)

// ─── The choice ──────────────────────────────────────────────────────────────
function toggle(line, isOn) {
  const before = picked.value
  const next = toggleTick(props.item.items, before, along.value, line.id, isOn)
  picked.value = next.picked
  along.value = next.along
  // Ticked as it is now: the next change is news again. What is only taken along was not looked at.
  if (isOn && isNews(line)) {
    looked.value = new Set([...looked.value, line.id])
    news.value = new Set([...news.value].filter((id) => !line.itemIds.includes(id)))
  }
  const names = lines.value.filter((l) => l !== line && before.has(l.id) !== isTicked(l)).map((l) => l.name)
  followed.value = names.length ? t(isOn ? 'moderation.request.tickedToo' : 'moderation.request.untickedToo', { names: names.join(', ') }) : ''
}

/** The card was read again, here or while the draft waited. */
function takeFresh(was) {
  const now = props.item
  if (now.version === was.version) return
  const before = picked.value
  picked.value = keepPicks(was.items, now.items, before)
  const fresh = newsOf(was.items, now.items)
  news.value = new Set([...news.value, ...fresh])
  // Nothing comes back unawares: what is news, or cannot be accepted any more, keeps no tick to return.
  const isOpen = (id) => !fresh.has(id) && now.items.some((i) => i.id === id && !i.blocked)
  along.value = new Set([...along.value].filter(isOpen))
  const names = lines.value.filter((l) => before.has(l.id) && !isTicked(l)).map((l) => l.name)
  followed.value = names.length ? t('moderation.request.dropped', { names: names.join(', ') }) : ''
}
if (props.draft) takeFresh(props.draft)
watch(() => props.item, (now, was) => takeFresh(was))

// At once: a card may go in the same moment, with its tab.
watch([note, picked, along, news, looked, isUnfolded], () => {
  const { version, items } = props.item
  emit('draft', { version, items, note: note.value, picked: picked.value, along: along.value, news: news.value, looked: looked.value, isUnfolded: isUnfolded.value })
}, { immediate: true, flush: 'sync' })

const decide = (accept) => emit('decide', { accept, note: note.value.trim() })

// A disabled button drops the focus: after a failure bring it back to the card.
watch(() => props.error, async (error) => {
  if (!error) return
  await nextTick()
  if (document.activeElement === document.body) heading.value?.focus()
})
</script>

<style scoped>
.request { display: flex; flex-direction: column; gap: 14px; margin-bottom: 0; }
.request__head { display: flex; align-items: baseline; justify-content: space-between; gap: 4px 16px; }
.request__name { min-width: 0; scroll-margin-top: calc(var(--header-h) + 24px); font-size: 20px; overflow-wrap: anywhere; outline: none; }
.request__title { min-width: 0; font-size: 15px; overflow-wrap: anywhere; }
.request__tree { flex: none; padding: 8px 0; font-size: 14px; text-decoration: underline; }
.request__meta { font-size: 14px; color: var(--text-2); overflow-wrap: anywhere; }
.request__family, .request__rows { display: flex; flex-direction: column; gap: 8px; list-style: none; }

.row {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 4px;
  padding: 8px 16px 8px 6px;
  border: 1px solid var(--line);
  border-radius: 12px;
}
.row--blocked { background: var(--bg-2); }
.row__tick { flex: none; display: grid; place-items: center; width: 44px; height: 44px; color: var(--text-3); }
.row__tick input { position: relative; z-index: 1; width: 22px; height: 22px; padding: 0; accent-color: var(--accent); cursor: pointer; }
.row__tick input:focus-visible { outline-offset: 2px; }
.row__body { flex: 1; min-width: 0; padding: 10px 0 6px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 16px; }
.row__body > * { grid-column: 1 / -1; }
.row__body .row__change { grid-column: 1; padding: 0; border: 0; border-radius: 0; background: none; }
/* What cannot be accepted must not look like something to come. */
.row--blocked :deep(.change__action), .row--blocked :deep(ins) { color: var(--text-2); }
.row__notes { font-size: 13px; overflow-wrap: anywhere; }
.row__news { color: var(--text); font-weight: 600; }
.row__warning { color: var(--mark-edit-text); }
.row__blocked { color: var(--mark-delete-text); font-weight: 500; }
.row__together { color: var(--text-2); }
.row__texts { position: relative; z-index: 1; width: fit-content; max-width: 100%; display: flex; flex-direction: column; gap: 8px; margin-top: 4px; font-size: 14px; }
.row__texts dt { font-size: 12px; color: var(--text-3); }
.row__texts dd { white-space: pre-line; overflow-wrap: anywhere; }
.row__links { position: relative; z-index: 1; grid-area: 1 / 2; align-self: start; max-width: 280px; display: flex; flex-direction: column; align-items: flex-end; font-size: 13px; text-align: right; }
.row__links a { padding: 2px 0; max-width: 100%; overflow-wrap: anywhere; text-decoration: underline; }
.row__label { position: absolute; inset: 0; cursor: pointer; }

.request__fold { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
.request__followed { font-size: 14px; color: var(--accent); overflow-wrap: anywhere; }
.request__followed:empty { margin-top: -14px; }
.request__answer { display: flex; flex-direction: column; gap: 6px; }
.request__answer label { font-size: 14px; color: var(--text-2); }
.request__hint { font-size: 13px; color: var(--text-3); }
.request__error { margin: 0; font-size: 14px; }
.request__actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
.request__actions .btn { min-height: 44px; }
.request__decline, .request__decline:hover { color: var(--mark-delete-text); border-color: var(--mark-delete-line); }

@media (max-width: 640px) {
  .request__head { flex-wrap: wrap; }
  .request__tree { padding: 12px 0; }
  .row { padding-right: 10px; }
  .row__body { grid-template-columns: minmax(0, 1fr); }
  .row__body .row__change { gap: 0; }
  .row__links { grid-area: auto; max-width: 100%; flex-flow: row wrap; gap: 0 16px; text-align: left; }
  .row__links a { display: inline-flex; align-items: center; min-height: 44px; padding: 0; }
  .request__fold .btn, .request__actions .btn { flex: 1 1 auto; min-height: 44px; }
}
</style>
