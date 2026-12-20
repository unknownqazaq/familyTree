<template>
  <!-- ── Edit mode: flat form ─────────────────────────────────────────────── -->
  <form v-if="isEdit" class="person-form" @submit.prevent="onSubmit">
    <div class="form-group">
      <label for="person-name">{{ t('person.nameLabel') }}</label>
      <input id="person-name" v-model="form.name" type="text" required :placeholder="t('person.namePlaceholder')" />
    </div>

    <div class="form-group">
      <label for="person-alt-name">{{ t('personForm.altName') }}</label>
      <input id="person-alt-name" v-model="form.alt_name" type="text" maxlength="255" :placeholder="t('personForm.altNameHint')" />
    </div>

    <div class="form-group">
      <label>{{ t('person.parentLabel') }}</label>
      <PersonPicker v-if="!locked" :placeholder="t('search.parentPlaceholder')" @select="onParentSelect" />
      <div v-if="selectedParent" class="selected-parent">
        {{ t('person.selected') }} {{ selectedParent.name }}
        <!-- No «×» when editing: the server ignores a null parent_id on update. -->
      </div>
      <p v-if="locked" id="person-locked-parent" class="field-hint">{{ t('personForm.locked') }}</p>
    </div>

    <div class="form-group wife-flag" :class="{ 'is-disabled': !wifeAllowed || locked }">
      <label class="wife-check">
        <input
          id="person-is-wife"
          v-model="form.isWife"
          type="checkbox"
          :disabled="!wifeAllowed || locked"
          :aria-describedby="locked ? 'person-is-wife-hint person-locked-parent' : 'person-is-wife-hint'"
        />
        <span>
          <span class="wife-check-label">{{ t('personForm.isWife') }}</span>
          <span id="person-is-wife-hint" class="wife-check-hint">{{ t('personForm.isWifeHint') }}</span>
        </span>
      </label>
    </div>

    <div v-if="!form.isWife" class="form-group wife-flag daughter-flag">
      <label class="wife-check">
        <input
          id="person-is-daughter"
          v-model="form.isDaughter"
          type="checkbox"
          aria-describedby="person-is-daughter-hint"
        />
        <span>
          <span class="wife-check-label">{{ t('personForm.isDaughter') }}</span>
          <span id="person-is-daughter-hint" class="wife-check-hint">{{ t('personForm.isDaughterHint') }}</span>
        </span>
      </label>
    </div>

    <div class="form-group">
      <label for="person-designation">{{ t('person.designationLabel') }}</label>
      <input id="person-designation" v-model="form.designation" type="text" :placeholder="t('person.designationPlaceholder')" />
    </div>

    <div class="form-group">
      <label for="person-reference">{{ t('person.referenceLabel') }}</label>
      <textarea id="person-reference" v-model="form.reference" rows="2" :placeholder="t('person.referencePlaceholder')"></textarea>
    </div>

    <div class="form-group">
      <label for="person-history">{{ t('person.historyLabel') }}</label>
      <textarea id="person-history" v-model="form.history" rows="4" :placeholder="t('person.historyPlaceholder')"></textarea>
    </div>

    <div class="form-group">
      <label for="person-access">{{ t('person.accessLabel') }}</label>
      <select id="person-access" v-model="form.access" :disabled="locked" :aria-describedby="locked ? 'person-locked-access' : undefined">
        <option value="private">{{ t('common.private') }}</option>
        <option value="public">{{ t('common.public') }}</option>
      </select>
      <p v-if="locked" id="person-locked-access" class="field-hint">{{ t('personForm.locked') }}</p>
    </div>

    <div class="form-actions">
      <button type="submit" class="btn-primary" :disabled="loading">
        {{ loading ? t('common.saving') : t('common.update') }}
      </button>
      <button type="button" class="btn-secondary" @click="$emit('cancel')">{{ t('common.cancel') }}</button>
    </div>

    <p v-if="error" class="error-msg" role="alert">{{ error }}</p>
  </form>

  <!-- ── Add mode: stepper wizard ─────────────────────────────────────────── -->
  <div v-else class="stepper-wrapper">

    <!-- Progress header -->
    <div class="stepper-header" role="list">
      <div
        v-for="(step, i) in steps"
        :key="i"
        class="step-item"
        :class="{ 'is-active': currentStep === i, 'is-done': currentStep > i }"
        role="listitem"
      >
        <div class="step-bubble">
          <svg v-if="currentStep > i" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
          <span v-else>{{ i + 1 }}</span>
        </div>
        <span class="step-label">{{ step.label }}</span>
        <div v-if="i < steps.length - 1" class="step-connector" :class="{ 'is-done': currentStep > i }"></div>
      </div>
    </div>

    <!-- Step body -->
    <div class="step-body">

      <!-- Step 1: Name -->
      <template v-if="currentStep === 0">
        <div class="step-intro">
          <div class="step-icon">👤</div>
          <h3>{{ steps[0].label }}</h3>
          <p>{{ steps[0].hint }}</p>
        </div>
        <div class="form-group" :class="{ 'has-error': nameError }">
          <label for="s-name">{{ t('person.nameLabel') }}</label>
          <input
            id="s-name"
            v-model="form.name"
            type="text"
            :placeholder="t('person.namePlaceholder')"
            @input="nameError = ''"
            @blur="validateName"
            autofocus
          />
          <span v-if="nameError" class="field-error">{{ nameError }}</span>
        </div>
        <div class="form-group">
          <label for="s-alt-name">{{ t('personForm.altName') }}</label>
          <input id="s-alt-name" v-model="form.alt_name" type="text" maxlength="255" :placeholder="t('personForm.altNameHint')" />
        </div>
      </template>

      <!-- Step 2: Relations -->
      <template v-else-if="currentStep === 1">
        <div class="step-intro">
          <div class="step-icon">🔗</div>
          <h3>{{ steps[1].label }}</h3>
          <p>{{ steps[1].hint }}</p>
        </div>
        <div class="form-group">
          <label>{{ t('person.parentLabel') }}</label>
          <PersonPicker :placeholder="t('search.parentPlaceholder')" @select="onParentSelect" />
          <div v-if="selectedParent" class="selected-parent">
            <span class="parent-avatar">{{ selectedParent.name.charAt(0).toUpperCase() }}</span>
            <span class="parent-name">{{ selectedParent.name }}</span>
            <button type="button" class="btn-remove" @click="clearParent">&times;</button>
          </div>
          <p v-else class="field-hint">{{ steps[1].skipHint }}</p>
        </div>
        <div class="form-group wife-flag" :class="{ 'is-disabled': !wifeAllowed }">
          <label class="wife-check">
            <input
              id="person-is-wife"
              v-model="form.isWife"
              type="checkbox"
              :disabled="!wifeAllowed"
              aria-describedby="person-is-wife-hint"
            />
            <span>
              <span class="wife-check-label">{{ t('personForm.isWife') }}</span>
              <span id="person-is-wife-hint" class="wife-check-hint">{{ t('personForm.isWifeHint') }}</span>
            </span>
          </label>
        </div>
        <div v-if="!form.isWife" class="form-group wife-flag daughter-flag">
          <label class="wife-check">
            <input
              id="person-is-daughter"
              v-model="form.isDaughter"
              type="checkbox"
              aria-describedby="person-is-daughter-hint"
            />
            <span>
              <span class="wife-check-label">{{ t('personForm.isDaughter') }}</span>
              <span id="person-is-daughter-hint" class="wife-check-hint">{{ t('personForm.isDaughterHint') }}</span>
            </span>
          </label>
        </div>
      </template>

      <!-- Step 3: Description -->
      <template v-else-if="currentStep === 2">
        <div class="step-intro">
          <div class="step-icon">📝</div>
          <h3>{{ steps[2].label }}</h3>
          <p>{{ steps[2].hint }}</p>
        </div>
        <div class="form-group">
          <label for="s-designation">{{ t('person.designationLabel') }}</label>
          <input id="s-designation" v-model="form.designation" type="text" :placeholder="t('person.designationPlaceholder')" />
        </div>
        <div class="form-group">
          <label for="s-reference">{{ t('person.referenceLabel') }}</label>
          <textarea id="s-reference" v-model="form.reference" rows="2" :placeholder="t('person.referencePlaceholder')"></textarea>
        </div>
        <div class="form-group">
          <label for="s-history">{{ t('person.historyLabel') }}</label>
          <textarea id="s-history" v-model="form.history" rows="3" :placeholder="t('person.historyPlaceholder')"></textarea>
        </div>
        <div class="form-group">
          <label for="s-access">{{ t('person.accessLabel') }}</label>
          <select id="s-access" v-model="form.access">
            <option value="private">{{ t('common.private') }}</option>
            <option value="public">{{ t('common.public') }}</option>
          </select>
        </div>
      </template>

      <!-- Step 4: Review -->
      <template v-else>
        <div class="step-intro">
          <div class="step-icon">✅</div>
          <h3>{{ steps[3].label }}</h3>
          <p>{{ steps[3].hint }}</p>
        </div>
        <div class="review-card">
          <div class="review-row">
            <span class="review-label">{{ t('person.nameLabel').replace(' *', '') }}</span>
            <strong class="review-value">{{ form.name }}</strong>
          </div>
          <div v-if="altName" class="review-row">
            <span class="review-label">{{ t('personForm.altName') }}</span>
            <strong class="review-value">{{ altName }}</strong>
          </div>
          <div class="review-row">
            <span class="review-label">{{ t('person.parentLabel') }}</span>
            <strong class="review-value">{{ selectedParent?.name || '—' }}</strong>
          </div>
          <div v-if="kind === 'wife'" class="review-row">
            <span class="review-label">{{ t('personForm.isWife') }}</span>
            <strong class="review-value">✓</strong>
          </div>
          <div v-if="form.isDaughter && kind !== 'wife'" class="review-row">
            <span class="review-label">{{ t('personForm.isDaughter') }}</span>
            <strong class="review-value">✓</strong>
          </div>
          <div v-if="form.designation" class="review-row">
            <span class="review-label">{{ t('person.designationLabel') }}</span>
            <strong class="review-value">{{ form.designation }}</strong>
          </div>
          <div v-if="form.reference" class="review-row">
            <span class="review-label">{{ t('person.referenceLabel') }}</span>
            <strong class="review-value review-long">{{ form.reference }}</strong>
          </div>
          <div v-if="form.history" class="review-row">
            <span class="review-label">{{ t('person.historyLabel') }}</span>
            <strong class="review-value review-long">{{ form.history }}</strong>
          </div>
          <div class="review-row">
            <span class="review-label">{{ t('person.accessLabel') }}</span>
            <span class="badge" :class="form.access === 'public' ? 'badge-public' : 'badge-private'">
              {{ form.access === 'public' ? t('common.public') : t('common.private') }}
            </span>
          </div>
        </div>
        <p v-if="error" class="error-msg">{{ error }}</p>
      </template>

    </div>

    <!-- Navigation -->
    <div class="step-nav">
      <button v-if="currentStep > 0" type="button" class="btn-secondary" @click="currentStep--">
        ← {{ navLabels.back }}
      </button>
      <button type="button" class="btn-secondary cancel-btn" @click="$emit('cancel')">
        {{ t('common.cancel') }}
      </button>
      <div style="flex: 1"></div>
      <button v-if="currentStep < steps.length - 1" type="button" class="btn-primary" @click="nextStep">
        {{ navLabels.next }} →
      </button>
      <button v-else type="button" class="btn-primary" :disabled="loading" @click="onSubmit">
        {{ loading ? t('common.saving') : t('common.create') }}
      </button>
    </div>

  </div>
</template>

<script setup>
import { ref, reactive, watch, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import PersonPicker from './search/PersonPicker.vue'
import { isWife } from '../utils/lineage'
import { genderOf } from '../utils/kinship'

const props = defineProps({
  initialData: { type: Object, default: null },
  isEdit:      { type: Boolean, default: false },
  loading:     { type: Boolean, default: false },
  error:       { type: String, default: null },
  /** Preselected parent (create mode, from ?parent=). */
  initialParent: { type: Object, default: null },
  /**
   * Edit mode, a record of an open request: the parent, «Жена» and the access
   * are shown but neither changed nor sent.
   */
  locked: { type: Boolean, default: false },
})

/** `parent-change`: the user has chosen another parent (an id) or none (null). */
const emit = defineEmits(['submit', 'cancel', 'parent-change'])
const { t } = useI18n()

const form = reactive({
  name: '',
  parent_id: null,
  designation: '',
  reference: '',
  history: '',
  access: 'public',
  alt_name: '',
  /** «Жена — мать ветки»: sent as kind 'wife' (only while a parent that is not a wife is chosen). */
  isWife: false,
  /** «Дочь»: sent as gender 'f' (shown only while «Жена» is not ticked; a wife is always 'f'). */
  isDaughter: false,
})

const selectedParent = ref(null)
const currentStep   = ref(0)
const nameError     = ref('')

// ── Stepper labels (reactive to locale changes) ────────────────────────────
const steps = computed(() => [
  { label: t('personForm.name.label'), hint: t('personForm.name.hint') },
  {
    label: t('personForm.relations.label'),
    hint: t('personForm.relations.hint'),
    skipHint: t('personForm.relations.skipHint'),
  },
  { label: t('personForm.description.label'), hint: t('personForm.description.hint') },
  { label: t('personForm.review.label'), hint: t('personForm.review.hint') },
])

const navLabels = computed(() => ({
  back: t('personForm.back'),
  next: t('personForm.next'),
}))

watch(
  () => props.initialData,
  (data, old) => {
    // The same person read again (they have joined a request): what was typed stays.
    if (data && old && data.id === old.id) return fillPlace(data)
    if (data) {
      form.name        = data.name        || ''
      form.parent_id   = data.parent_id   || null
      form.designation = data.designation || ''
      form.reference   = data.reference   || ''
      form.history     = data.history     || ''
      form.access      = data.access      || 'public'
      form.alt_name    = data.alt_name    || ''
      form.isWife      = isWife(data)
      form.isDaughter  = !form.isWife && genderOf(data) === 'f'
    }
  },
  { immediate: true }
)

/** Where the person stands and who sees them, as the record says. */
function fillPlace(data) {
  const wife = isWife(data)
  // «Жена» ticked by hand has cleared «Дочь».
  if (form.isWife !== wife) form.isDaughter = !wife && genderOf(data) === 'f'
  form.parent_id = data.parent_id || null
  form.access = data.access || 'public'
  form.isWife = wife
  selectedParent.value = props.initialParent ?? null
}

watch(
  () => props.initialParent,
  (parent) => {
    // Never keep a previous parent: the form is reused across :id / ?parent.
    selectedParent.value = parent ?? null
    if (parent) form.parent_id = parent.id
    // Edit keeps the id from initialData (a hidden parent has no record);
    // create follows the query, which no longer names a parent.
    else if (!props.isEdit) form.parent_id = null
  },
  { immediate: true }
)

/**
 * A wife hangs under her husband: a parent must be chosen and must not be a
 * wife himself. A parent whose record isn't loaded (edit mode, hidden) is
 * not known to be a wife; the server checks it anyway.
 */
const wifeAllowed = computed(() => form.parent_id != null && !isWife(selectedParent.value))
// Losing the parent (or picking a wife) unticks the box, so it never stays checked while disabled.
watch(wifeAllowed, (ok) => {
  if (!ok) form.isWife = false
})

const altName = computed(() => form.alt_name.trim())
const kind = computed(() => (form.isWife && wifeAllowed.value ? 'wife' : 'person'))
// A wife is always 'f'; ticking «Жена» clears «Дочь», so unticking it again gives a son.
watch(
  () => form.isWife,
  (wife) => {
    if (wife) form.isDaughter = false
  },
)
const gender = computed(() => (kind.value === 'wife' || form.isDaughter ? 'f' : 'm'))

function validateName() {
  if (!form.name.trim()) {
    nameError.value = t('personForm.nameRequired')
    return false
  }
  nameError.value = ''
  return true
}

function nextStep() {
  if (currentStep.value === 0 && !validateName()) return
  currentStep.value++
}

function onParentSelect(person) {
  selectedParent.value = person
  form.parent_id = person.id
  emit('parent-change', person.id)
}

function clearParent() {
  selectedParent.value = null
  form.parent_id = null
  emit('parent-change', null)
}

function onSubmit() {
  if (!form.name.trim()) {
    currentStep.value = 0
    validateName()
    return
  }
  const { isWife: _wife, isDaughter: _daughter, parent_id, access, ...fields } = form
  // Editing sends '' for an emptied alt name: the server clears it ('' → NULL),
  // while null would mean «not sent» and keep the old one.
  const alt = altName.value || (props.isEdit ? '' : null)
  // Not sent while locked: the request may have moved the person since.
  const place = props.locked ? {} : { parent_id, access, kind: kind.value }
  emit('submit', { ...fields, ...place, alt_name: alt, gender: gender.value })
}
</script>

<style scoped>
/* ── Shared form ─────────────────────────────────────────────────────────── */
.person-form {
  max-width: 600px;
}

.form-group {
  margin-bottom: 16px;
}

.form-group label {
  display: block;
  margin-bottom: 4px;
  font-weight: 600;
  font-size: 14px;
}

.form-actions {
  display: flex;
  gap: 8px;
  margin-top: 24px;
}

.selected-parent {
  margin-top: 8px;
  padding: 8px 12px;
  background: var(--bg-2);
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.btn-remove {
  background: none;
  border: none;
  color: var(--danger);
  font-size: 18px;
  padding: 0 4px;
  cursor: pointer;
  line-height: 1;
  box-shadow: none;
}

.btn-remove:hover { transform: none; }

.field-error {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--danger);
}

.form-group.has-error input,
.form-group.has-error textarea,
.form-group.has-error select {
  border-color: var(--danger);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--danger) 14%, transparent);
}

/* ── «Жена — мать ветки» ───────────────────────────────────────────────── */
.wife-flag .wife-check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 0;
  padding: 12px;
  border-radius: 12px;
  background: var(--bg-2);
  font-weight: 400;
  cursor: pointer;
}
.wife-check input {
  width: 18px;
  height: 18px;
  flex: none;
  margin: 2px 0 0;
  padding: 0;
  accent-color: var(--accent);
}
.wife-check-label {
  display: block;
  font-weight: 600;
  font-size: 14px;
}
.wife-check-hint {
  display: block;
  margin-top: 2px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text-2);
}
.wife-flag.is-disabled .wife-check {
  cursor: default;
  opacity: 0.6;
}
#person-access:disabled {
  background: var(--bg-2);
  color: var(--text-2);
  cursor: default;
  opacity: 1;
}

/* ── Stepper wrapper ─────────────────────────────────────────────────────── */
.stepper-wrapper {
  max-width: 580px;
}

/* ── Stepper header ──────────────────────────────────────────────────────── */
.stepper-header {
  display: flex;
  align-items: flex-start;
  margin-bottom: 32px;
  gap: 0;
}

.step-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  position: relative;
  flex: 1;
}

.step-bubble {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  border: 2px solid var(--line);
  background: var(--bg);
  color: var(--text-3);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
  transition: border-color 0.2s, background 0.2s, color 0.2s;
  z-index: 1;
}

.step-item.is-active .step-bubble {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--accent-contrast);
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}

.step-item.is-done .step-bubble {
  border-color: var(--accent);
  background: var(--node-branch-bg);
  color: var(--node-branch-text);
}

.step-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  margin-top: 6px;
  text-align: center;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.step-item.is-active .step-label { color: var(--accent-hover); }
.step-item.is-done  .step-label  { color: var(--accent); }

.step-connector {
  position: absolute;
  top: 15px;
  left: calc(50% + 16px);
  right: calc(-50% + 16px);
  height: 2px;
  background: var(--line);
  transition: background 0.3s;
  z-index: 0;
}

.step-connector.is-done { background: var(--accent); }

/* ── Step body ───────────────────────────────────────────────────────────── */
.step-body {
  min-height: 280px;
  margin-bottom: 24px;
}

.step-intro {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  margin-bottom: 24px;
}

.step-icon {
  font-size: 28px;
  line-height: 1;
  margin-bottom: 4px;
}

.step-intro h3 {
  font-size: 18px;
  font-weight: 700;
  color: var(--text);
  margin: 0;
}

.step-intro p {
  font-size: 13px;
  color: var(--text-2);
  margin: 0;
}

.field-hint {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-3);
}

.parent-avatar {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-contrast);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}

.parent-name { font-weight: 600; font-size: 14px; }

/* ── Review card ─────────────────────────────────────────────────────────── */
.review-card {
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.review-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.review-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  min-width: 100px;
  padding-top: 1px;
}

.review-value {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.review-long {
  font-weight: 400;
  color: var(--text-2);
  line-height: 1.5;
}

/* ── Step navigation ─────────────────────────────────────────────────────── */
.step-nav {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
}

.cancel-btn {
  font-size: 13px;
  padding: 8px 12px;
}

@media (max-width: 480px) {
  .step-label { display: none; }
  .step-connector { top: 15px; }
  .cancel-btn { display: none; }
}
</style>
