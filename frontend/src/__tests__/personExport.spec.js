/**
 * Excel export rows: every column of the import template plus the alt name
 * and the kind (since migration 004 the alt name is no longer inside `name`).
 */
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import { messages } from '../i18n/index.js'
import { buildExportRows } from '../utils/personExport'

const tFor = (locale) => createI18n({ legacy: false, locale, fallbackLocale: 'en', messages }).global.t

describe('buildExportRows', () => {
  it('a wife with an alt name, a person without one', () => {
    const rows = buildExportRows(
      [
        { id: 103, name: 'Күнбөпе', alt_name: 'Күнім', kind: 'wife', parent_id: 96, designation: null, access: 'public' },
        { id: 1012, name: 'Сақаба', alt_name: null, kind: 'person', parent_id: 952, reference: 'r', history: 'h' },
      ],
      tFor('ru'),
    )
    expect(rows).toEqual([
      {
        id: 103,
        row_key: '',
        parent_key: '',
        name: 'Күнбөпе',
        alt_name: 'Күнім',
        kind: 'мать ветки',
        parent_id: 96,
        parent_name: '',
        designation: '',
        reference: '',
        history: '',
        access: 'public',
      },
      {
        id: 1012,
        row_key: '',
        parent_key: '',
        name: 'Сақаба',
        alt_name: '',
        kind: '',
        parent_id: 952,
        parent_name: '',
        designation: '',
        reference: 'r',
        history: 'h',
        access: 'private',
      },
    ])
    // column order in the sheet = key order of the first row
    expect(Object.keys(rows[0]).slice(3, 6)).toEqual(['name', 'alt_name', 'kind'])
  })

  it('the kind text follows the locale; a root has an empty parent_id', () => {
    const [row] = buildExportRows([{ id: 1, name: 'Алаш', kind: 'wife', parent_id: null }], tFor('kk'))
    expect(row.kind).toBe('бұтақ анасы')
    expect(row.parent_id).toBe('')
  })
})
