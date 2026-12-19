/**
 * personExport.js
 *
 * Rows of the Excel export: the import template's columns (so a sheet can be
 * edited and imported back) plus `alt_name` and `kind`, which are export-only
 * for now (the import does not read them). `kind` is the «мать ветки» text
 * for a wife and empty otherwise.
 */
import { isWife } from './lineage'

/**
 * @param {object[]} persons
 * @param {(key: string) => string} t vue-i18n `t`
 * @returns {object[]} one plain object per person; key order = column order
 */
export function buildExportRows(persons, t) {
  return persons.map((person) => ({
    id: person.id,
    row_key: '',
    parent_key: '',
    name: person.name,
    alt_name: person.alt_name ?? '',
    kind: isWife(person) ? t('tree.branchMother') : '',
    parent_id: person.parent_id ?? '',
    parent_name: '',
    designation: person.designation ?? '',
    reference: person.reference ?? '',
    history: person.history ?? '',
    access: person.access ?? 'private',
  }))
}
