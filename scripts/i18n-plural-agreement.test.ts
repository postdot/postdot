// cspell:ignore kanały zmienione kanałów zmienionych Importowano tagi tagów podpisy podpisów
import { describe, expect, test } from 'bun:test'

import arCatalog from '../apps/web/messages/ar.json'
import plCatalog from '../apps/web/messages/pl.json'
import ruCatalog from '../apps/web/messages/ru.json'

type Catalog = Record<string, string | ReadonlyArray<{ readonly match: Record<string, string> }>>

function pluralForms(catalog: Catalog): Array<[string, Map<string, string>]> {
    return Object.entries(catalog).flatMap(([key, message]) => {
        if (typeof message === 'string') return []
        const entry = message[0]
        if (entry === undefined || typeof entry.match !== 'object') return []
        return [
            [
                key,
                new Map(
                    Object.entries(entry.match).map(([when, text]) => [
                        when.split('=').at(-1) ?? when,
                        text,
                    ])
                ),
            ],
        ]
    })
}

const REQUIRED_FORMS = {
    ar: ['zero', 'one', 'two', 'few', 'many', 'other'],
    pl: ['one', 'few', 'many', 'other'],
    ru: ['one', 'few', 'many', 'other'],
} as const

describe('CLDR plural agreement in Arabic, Polish, and Russian', () => {
    for (const [locale, catalog] of [
        ['ar', arCatalog],
        ['pl', plCatalog],
        ['ru', ruCatalog],
    ] as const) {
        test(`${locale} declares every required CLDR plural form`, () => {
            const missing = pluralForms(catalog as Catalog).flatMap(([key, forms]) => {
                const absent = REQUIRED_FORMS[locale].filter(category => !forms.has(category))
                return absent.length > 0 ? [`${key}: missing ${absent.join(', ')}`] : []
            })
            expect(missing).toEqual([])
        })
    }

    test('Polish nominative and accusative counted nouns distinguish few (2-4) from many (5+)', () => {
        const pl = new Map(pluralForms(plCatalog as Catalog))
        expect(pl.get('editor_pending_channels')?.get('few')).toBe('{c} kanały zmienione')
        expect(pl.get('editor_pending_channels')?.get('many')).toBe('{c} kanałów zmienionych')
        expect(pl.get('project_archive_imported_tags_message')?.get('few')).toBe(
            'Importowano {c} tagi'
        )
        expect(pl.get('project_archive_imported_tags_message')?.get('many')).toBe(
            'Importowano {c} tagów'
        )
        expect(pl.get('project_archive_imported_signatures_message')?.get('few')).toBe(
            'Importowano {c} podpisy'
        )
        expect(pl.get('project_archive_imported_signatures_message')?.get('many')).toBe(
            'Importowano {c} podpisów'
        )
    })

    test('Russian nominative and accusative counted nouns distinguish few (2-4) from many (5+)', () => {
        const ru = new Map(pluralForms(ruCatalog as Catalog))
        expect(ru.get('editor_pending_channels')?.get('few')).toBe('{c} канала изменены')
        expect(ru.get('editor_pending_channels')?.get('many')).toBe('{c} каналов изменены')
        expect(ru.get('lifecycle_scheduled_pending')?.get('few')).toBe(
            '{t} запланированные публикации останутся в расписании, пока вы не отметите флажок ниже.'
        )
        expect(ru.get('lifecycle_scheduled_pending')?.get('many')).toBe(
            '{t} запланированных публикаций останутся в расписании, пока вы не отметите флажок ниже.'
        )
        expect(ru.get('project_archive_imported_tags_message')?.get('few')).toBe(
            'Импортировано {c} тега'
        )
        expect(ru.get('project_archive_imported_tags_message')?.get('many')).toBe(
            'Импортировано {c} тегов'
        )
        expect(ru.get('project_archive_imported_signatures_message')?.get('few')).toBe(
            'Импортировано {c} подписи'
        )
        expect(ru.get('project_archive_imported_signatures_message')?.get('many')).toBe(
            'Импортировано {c} подписей'
        )
    })
})
