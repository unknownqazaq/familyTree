<template>
  <div class="edit-person">
    <h2>{{ isEdit ? t('person.editTitle') : t('person.addTitle') }}</h2>

    <div v-if="!isEdit && canUseExcel" class="excel-tools card">
      <h3>{{ t('person.excel.title') }}</h3>
      <p>{{ t('person.excel.description') }}</p>

      <div class="excel-actions">
        <button type="button" class="btn-secondary" :disabled="excelLoading" @click="downloadTemplate">
          {{ t('person.excel.downloadTemplate') }}
        </button>
        <button type="button" class="btn-secondary" :disabled="excelLoading" @click="exportToExcel">
          {{ t('person.excel.exportAll') }}
        </button>
        <button type="button" class="btn-primary" :disabled="excelLoading" @click="openImportDialog">
          {{ excelLoading ? t('person.excel.processing') : t('person.excel.import') }}
        </button>
        <input
          ref="excelInputRef"
          class="excel-input"
          type="file"
          accept=".xlsx,.xls,.csv"
          @change="handleImport"
        />
      </div>

      <ul class="excel-notes">
        <li>{{ t('person.excel.noteParentKey') }}</li>
        <li>{{ t('person.excel.noteParentId') }}</li>
        <li>{{ t('person.excel.noteOrder') }}</li>
      </ul>

      <p v-if="excelSuccess" class="success-msg">{{ excelSuccess }}</p>
      <p v-if="excelError" class="error-msg">{{ excelError }}</p>
    </div>

    <ModerationNote v-if="isEdit" :person="personData" />
    <DeletionNote v-if="isEdit" ref="deletionNote" :person="personData" @cancelled="onDeletionCancelled" />

    <PersonForm
      :initial-data="personData"
      :initial-parent="isEdit ? editParent : parentPerson"
      :is-edit="isEdit"
      :loading="loading"
      :error="error"
      :locked="locked"
      @submit="handleSubmit"
      @cancel="router.back()"
      @parent-change="onParentChange"
    />

    <!-- Nobody is added or moved here under somebody new of an open request. -->
    <div v-if="parentLock" class="card edit-person__locked edit-person__parent-locked" role="note">
      <RequestLock :person="parentLock.person" :parent="parentLock.parent" adding />
    </div>

    <!-- Instead of the deletion: it is done in the panel, or after the decision. -->
    <div v-if="isEdit && locked" ref="lockNote" class="card edit-person__locked" role="note" tabindex="-1">
      <RequestLock :person="personData" :parent="editParent" :husband="editHusband" />
    </div>
    <div v-else-if="isEdit && !personData?.deletion_requested" class="danger-zone card" style="margin-top: 32px">
      <h3>{{ t('person.dangerTitle') }}</h3>
      <p>{{ deleteReviewed ? t('person.dangerReviewText') : t('person.dangerText') }}</p>
      <button ref="deleteBtn" class="btn-danger" @click="handleDelete">{{ t('person.deletePerson') }}</button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useTreeStore } from '../stores/tree'
import { useAuthStore } from '../stores/auth'
import PersonForm from '../components/PersonForm.vue'
import ModerationNote from '../components/moderation/ModerationNote.vue'
import DeletionNote from '../components/moderation/DeletionNote.vue'
import RequestLock from '../components/requests/RequestLock.vue'
import { deleteNeedsReview } from '../utils/permissions'
import { isWife } from '../utils/lineage'
import { buildExportRows } from '../utils/personExport'

const route = useRoute()
const router = useRouter()
const treeStore = useTreeStore()
const authStore = useAuthStore()

const isEdit = computed(() => !!route.params.id)
const canUseExcel = computed(() => Boolean(authStore.isStaff))
const personData = ref(null)
const loading = ref(false)
const error = ref(null)
const excelInputRef = ref(null)
const excelLoading = ref(false)
const excelError = ref(null)
const excelSuccess = ref(null)
const { t } = useI18n()

let xlsxPromise = null

// Create mode: ?parent=<id> preselects the parent (e.g. «Add child» on the tree).
const parentId = computed(() => {
  if (isEdit.value) return null
  const id = Number(route.query.parent)
  return Number.isInteger(id) && id > 0 ? id : null
})
const parentPerson = ref(null)

/**
 * The chosen parent is somebody new of an open request, so that nobody is
 * added or moved under him here: `person`, and for a mother `parent`, her
 * husband, as RequestLock wants them.
 */
const parentLock = ref(null)

/** The lock of a parent whose record says he is in a request. */
async function lockOf(person) {
  const { parent } = isWife(person) ? await readParents(person.parent_id) : { parent: null }
  return { person, parent }
}

/** The answer was the request's: read the parent again for the note, whatever the read says. */
async function showParentLock(id) {
  const page = route.fullPath
  const { person } = await treeStore.fetchPersonResult(id)
  const lock = await lockOf({ id, name: '', ...person, in_request: true })
  if (route.fullPath === page) parentLock.value = lock
}

/** Another parent is chosen: what was said of the one in a request is past. */
function onParentChange() {
  if (!parentLock.value) return
  parentLock.value = null
  if (error.value === t('person.parentInRequest')) error.value = null
}

watch(
  parentId,
  async (id) => {
    parentPerson.value = null
    parentLock.value = null
    if (!id) return
    const parent = await treeStore.fetchPerson(id)
    if (parentId.value !== id) return
    parentPerson.value = parent
    if (!parent?.in_request) return
    const lock = await lockOf(parent)
    if (parentId.value === id) parentLock.value = lock
  },
  { immediate: true }
)

// Edit mode: the current parent, so the form shows it and knows whether it is
// a wife («Жена — мать ветки» is off under a wife). A hidden parent stays null.
const editParent = ref(null)
/** Her husband when the parent is a wife (the panel of his family), if seen. */
const editHusband = ref(null)

/**
 * The parent and, for a wife, her husband, as far as the viewer sees them.
 * `known`: those shown now; a read that fails keeps them, it is no news.
 */
async function readParents(parentId, known = null) {
  if (parentId == null) return { parent: null, husband: null }
  const { status, person: parent } = await treeStore.fetchPersonResult(parentId)
  if (status === 'error' && known?.parent?.id === parentId) return known
  let husband = null
  if (isWife(parent) && parent.parent_id != null) ({ person: husband } = await treeStore.fetchPersonResult(parent.parent_id))
  return { parent, husband }
}
/** A record of an open request: not moved, hidden or deleted here, by anybody. */
const locked = computed(() => isEdit.value && !!personData.value?.in_request)
const lockNote = ref(null)

const isInRequest = (e) => e?.response?.status === 409 && e.response.data?.error === 'person in request'

/**
 * The person has joined a request since the page was read: close what it
 * closes, as the record is now. The form keeps what was typed.
 */
async function relock(id) {
  const { person: fresh } = await treeStore.fetchPersonResult(id)
  const found = fresh && (await readParents(fresh.parent_id, { parent: editParent.value, husband: editHusband.value }))
  if (personData.value?.id !== id) return
  // The answer was the request's, whatever this read says.
  if (fresh) {
    editParent.value = found.parent
    editHusband.value = found.husband
    personData.value = { ...fresh, in_request: true }
  } else {
    personData.value = { ...personData.value, in_request: true }
  }
}

watch(
  () => route.params.id,
  async (newId) => {
    if (newId) parentLock.value = null
    editParent.value = null
    editHusband.value = null
    if (newId) {
      const person = await treeStore.fetchPerson(parseInt(newId))
      if (route.params.id !== newId) return
      if (person) {
        personData.value = person
        const { parent, husband } = await readParents(person.parent_id)
        if (route.params.id === newId) {
          editParent.value = parent
          editHusband.value = husband
        }
      }
    } else {
      personData.value = null
    }
  },
  { immediate: true }
)

/** Server validation messages the form can explain; others show as they come. */
const SERVER_ERRORS = {
  'wife must have a parent': 'personForm.errors.wifeNeedsParent',
  'parent cannot be a wife': 'personForm.errors.parentIsWife',
  'wife cannot have wives': 'personForm.errors.wifeHasWives',
  'husband must be male': 'personForm.errors.husbandMustBeMale',
  "wife's parent must be male": 'personForm.errors.wifeParentMustBeMale',
  'alt_name too long': 'personForm.errors.altNameTooLong',
  'parent not found': 'personForm.errors.parentNotFound',
  'parent is a descendant': 'personForm.errors.parentIsDescendant',
  'invalid kind': 'person.saveFailed',
}

function openImportDialog() {
  if (!canUseExcel.value) {
    excelError.value = t('person.excel.forbidden')
    return
  }
  excelError.value = null
  excelSuccess.value = null
  excelInputRef.value?.click()
}

async function loadXlsx() {
  if (!xlsxPromise) {
    xlsxPromise = import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm')
  }
  return xlsxPromise
}

function normalizeText(value) {
  if (value == null) return ''
  return String(value).trim()
}

function normalizeOptional(value) {
  const normalized = normalizeText(value)
  return normalized.length > 0 ? normalized : null
}

function normalizeAccess(value) {
  const normalized = normalizeText(value).toLowerCase()
  if (normalized === 'public' || normalized === 'публичный') return 'public'
  return 'private'
}

function parseOptionalInt(value) {
  const normalized = normalizeText(value)
  if (!normalized) return null
  const parsed = Number(normalized)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function getCell(raw, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      return raw[key]
    }
  }
  return ''
}

function toImportRow(raw, index) {
  return {
    rowNumber: index + 2,
    rowKey: normalizeText(getCell(raw, ['row_key', 'key', 'rowKey'])),
    parentKey: normalizeText(getCell(raw, ['parent_key', 'parentKey'])),
    parentId: parseOptionalInt(getCell(raw, ['parent_id', 'parentId'])),
    parentName: normalizeText(getCell(raw, ['parent_name', 'parentName'])),
    name: normalizeText(getCell(raw, ['name', 'Name', 'имя', 'Имя'])),
    designation: normalizeOptional(getCell(raw, ['designation', 'Designation', 'титул', 'Титул'])),
    reference: normalizeOptional(getCell(raw, ['reference', 'Reference', 'источник', 'Источник'])),
    history: normalizeOptional(getCell(raw, ['history', 'History', 'история', 'История'])),
    access: normalizeAccess(getCell(raw, ['access', 'Access', 'доступ', 'Доступ'])),
  }
}

function createNameIndex(persons) {
  const index = new Map()
  persons.forEach((person) => {
    const key = normalizeText(person.name).toLowerCase()
    if (!key) return
    const ids = index.get(key) || []
    ids.push(person.id)
    index.set(key, ids)
  })
  return index
}

function resolveParent(row, keyIndex, nameIndex) {
  if (row.parentKey) {
    if (keyIndex.has(row.parentKey)) {
      return { status: 'ok', parentId: keyIndex.get(row.parentKey) }
    }
    return { status: 'wait' }
  }

  if (row.parentId != null) {
    return { status: 'ok', parentId: row.parentId }
  }

  if (row.parentName) {
    const key = row.parentName.toLowerCase()
    const matches = nameIndex.get(key) || []
    if (matches.length === 1) {
      return { status: 'ok', parentId: matches[0] }
    }
    if (matches.length > 1) {
      return { status: 'ambiguous' }
    }
    return { status: 'wait' }
  }

  return { status: 'ok', parentId: null }
}

async function handleImport(event) {
  if (!canUseExcel.value) {
    excelError.value = t('person.excel.forbidden')
    return
  }

  const file = event.target.files?.[0]
  if (!file) return

  excelError.value = null
  excelSuccess.value = null
  excelLoading.value = true

  try {
    const XLSX = await loadXlsx()
    await treeStore.fetchFullTree()

    const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
    const firstSheetName = workbook.SheetNames[0]
    if (!firstSheetName) {
      throw new Error(t('person.excel.emptyFile'))
    }

    const sheet = workbook.Sheets[firstSheetName]
    const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' })
    if (!rawRows.length) {
      throw new Error(t('person.excel.emptyFile'))
    }

    const pending = rawRows.map((raw, index) => toImportRow(raw, index))
    const keyIndex = new Map()
    const nameIndex = createNameIndex(treeStore.persons)
    let importedCount = 0

    while (pending.length > 0) {
      let progressed = false

      for (let i = 0; i < pending.length; i += 1) {
        const row = pending[i]

        if (!row.name) {
          throw new Error(t('person.excel.rowWithoutName', { row: row.rowNumber }))
        }

        const parent = resolveParent(row, keyIndex, nameIndex)
        if (parent.status === 'wait') {
          continue
        }
        if (parent.status === 'ambiguous') {
          throw new Error(t('person.excel.ambiguousParent', { row: row.rowNumber, parent: row.parentName }))
        }

        const payload = {
          name: row.name,
          parent_id: parent.parentId,
          designation: row.designation,
          reference: row.reference,
          history: row.history,
          access: row.access,
        }

        const created = await treeStore.createPerson(payload)
        importedCount += 1
        progressed = true

        if (row.rowKey) {
          keyIndex.set(row.rowKey, created.id)
        }

        const nameKey = row.name.toLowerCase()
        const ids = nameIndex.get(nameKey) || []
        ids.push(created.id)
        nameIndex.set(nameKey, ids)

        pending.splice(i, 1)
        i -= 1
      }

      if (!progressed) {
        const unresolvedRows = pending.map((row) => row.rowNumber).join(', ')
        throw new Error(t('person.excel.unresolvedParents', { rows: unresolvedRows }))
      }
    }

    await treeStore.fetchFullTree()
    excelSuccess.value = t('person.excel.importSuccess', { count: importedCount })
  } catch (e) {
    excelError.value = e?.response?.data?.error || e?.message || t('person.excel.importFailed')
  } finally {
    excelLoading.value = false
    if (excelInputRef.value) {
      excelInputRef.value.value = ''
    }
  }
}

async function exportToExcel() {
  if (!canUseExcel.value) {
    excelError.value = t('person.excel.forbidden')
    return
  }

  excelError.value = null
  excelSuccess.value = null
  excelLoading.value = true

  try {
    const XLSX = await loadXlsx()
    await treeStore.fetchFullTree()

    const rows = buildExportRows(treeStore.persons, t)

    const worksheet = XLSX.utils.json_to_sheet(rows)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Persons')
    XLSX.writeFile(workbook, `family-tree-export-${new Date().toISOString().slice(0, 10)}.xlsx`)

    excelSuccess.value = t('person.excel.exportSuccess', { count: rows.length })
  } catch (e) {
    excelError.value = e?.message || t('person.excel.exportFailed')
  } finally {
    excelLoading.value = false
  }
}

async function downloadTemplate() {
  if (!canUseExcel.value) {
    excelError.value = t('person.excel.forbidden')
    return
  }

  excelError.value = null
  excelSuccess.value = null
  excelLoading.value = true

  try {
    const XLSX = await loadXlsx()
    const rows = [
      {
        row_key: 'root_1',
        parent_key: '',
        name: 'Tumarkhan',
        parent_id: '',
        parent_name: '',
        designation: '',
        reference: '',
        history: '',
        access: 'public',
      },
      {
        row_key: 'child_1',
        parent_key: 'root_1',
        name: 'Rakhmet',
        parent_id: '',
        parent_name: '',
        designation: '',
        reference: '',
        history: '',
        access: 'private',
      },
    ]

    const worksheet = XLSX.utils.json_to_sheet(rows)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Template')
    XLSX.writeFile(workbook, 'family-tree-import-template.xlsx')

    excelSuccess.value = t('person.excel.templateReady')
  } catch (e) {
    excelError.value = e?.message || t('person.excel.exportFailed')
  } finally {
    excelLoading.value = false
  }
}

async function handleSubmit(formData) {
  loading.value = true
  error.value = null
  parentLock.value = null

  try {
    if (isEdit.value) {
      await treeStore.updatePerson(parseInt(route.params.id), formData)
    } else {
      await treeStore.createPerson(formData)
    }
    // Back to where the user was: the edited person, or the new person's parent.
    if (isEdit.value) router.push('/tree/' + route.params.id)
    else router.push(parentId.value ? '/tree/' + parentId.value : '/tree')
  } catch (e) {
    const status = e.response?.status
    const msg = e.response?.data?.error
    const id = isEdit.value ? parseInt(route.params.id) : null
    const moved = isEdit.value && formData.parent_id != null && formData.parent_id !== personData.value?.parent_id
    // A move is refused for the record or for its new parent: the record is asked first, as the server does.
    if (isInRequest(e) && moved && !(await treeStore.fetchPersonResult(id)).person?.in_request) {
      error.value = t('person.parentInRequest')
      await showParentLock(formData.parent_id)
    } else if (isEdit.value && isInRequest(e)) {
      error.value = t('person.joinedRequest')
      await relock(id)
    } else if (isInRequest(e) && formData.parent_id != null) {
      error.value = t('person.parentInRequest')
      await showParentLock(formData.parent_id)
    } else if (status === 500 && msg === 'failed to create person') {
      error.value = t('person.saveFailed') + '. ' + t('person.saveFailedHint')
    } else if (status === 400 && SERVER_ERRORS[msg]) {
      error.value = t(SERVER_ERRORS[msg])
    } else {
      error.value = msg || t('person.saveFailed')
    }
  } finally {
    loading.value = false
  }
}

const deletionNote = ref(null)
const deleteBtn = ref(null)
async function onDeletionCancelled() {
  personData.value.deletion_requested = false
  await nextTick()
  deleteBtn.value?.focus()
}

const deleteReviewed = computed(() => deleteNeedsReview(personData.value, authStore.user))

async function handleDelete() {
  if (!confirm(deleteReviewed.value ? t('person.deleteReviewConfirm') : t('person.deleteConfirm'))) return

  const id = parseInt(route.params.id)
  try {
    if (await treeStore.deletePerson(id)) {
      // Stays on the page: the note at the top says what happens next.
      if (personData.value?.id !== id) return
      personData.value.deletion_requested = true
      if (personData.value.moderation_note?.action === 'kept') personData.value.moderation_note = null // answered anew
      window.scrollTo?.({ top: 0 })
      await nextTick()
      deletionNote.value?.focus()
      return
    }
    router.push('/tree')
  } catch (e) {
    if (isInRequest(e)) {
      await relock(id)
      await nextTick()
      lockNote.value?.focus()
      return
    }
    error.value = e.response?.status === 409 && e.response?.data?.error === 'person has wives'
      ? t('errors.hasWives')
      : e.response?.data?.error || t('person.deleteFailed')
  }
}
</script>

<style scoped>
.edit-person {
  max-width: 760px;
  margin: 0 auto;
}

.edit-person h2 {
  margin-bottom: 24px;
}

.excel-tools {
  margin-bottom: 20px;
  border: 1px solid var(--line);
  background: var(--bg);
}

.excel-tools h3 {
  margin-bottom: 8px;
}

.excel-tools p {
  color: var(--text-2);
  font-size: 14px;
  margin-bottom: 12px;
}

.excel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.excel-input {
  display: none;
}

.excel-notes {
  margin: 0;
  padding-left: 18px;
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.5;
}

.excel-notes li + li {
  margin-top: 4px;
}

.danger-zone {
  border: 1px solid var(--danger);
}

.edit-person__locked {
  margin-top: 32px;
  background: var(--warn-bg);
  border-color: transparent;
  box-shadow: none;
  color: var(--warn-text);
  font-size: 14px;
  line-height: 1.5;
}
.edit-person__locked:focus { outline: 2px solid currentColor; outline-offset: 2px; }
.edit-person__locked :deep(a) { color: inherit; text-decoration: underline; }

.danger-zone h3 {
  color: var(--danger);
  margin-bottom: 8px;
}

.danger-zone p {
  font-size: 14px;
  color: var(--text-2);
  margin-bottom: 12px;
}
</style>
