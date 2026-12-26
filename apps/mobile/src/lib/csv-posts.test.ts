import { describe, expect, it } from 'bun:test'

import type { CsvImportRowResult } from '@postdot/core/csv-import'

import { canBeRead, csvFileFrom, rowsInOrder, withColumn, withResult } from './csv-posts'

const found = {
    headers: ['Message', 'When', 'Account'],
    detected: {
        text: 'Message',
        scheduledAt: 'When',
        title: null,
        channels: 'Account',
        mediaUrl: null,
        link: null,
        tags: null,
    },
    preset: null,
    dateFormat: 'us' as const,
    dateFormatAmbiguous: false,
    channelValues: ['field notes ', 'Twice', 'Nowhere'],
}
const channels = [
    { id: 'one', name: 'Field Notes' },
    { id: 'two', name: 'Twice' },
    { id: 'three', name: 'twice' },
]
const source = { name: 'posts.csv', csv: 'x', importId: 'same' }
const row = (rowNumber: number, status: CsvImportRowResult['status']) =>
    ({ rowNumber, status }) as CsvImportRowResult

describe('a CSV file on the phone', () => {
    it('recognizes a channel only when one has that name', () => {
        expect(csvFileFrom(source, found, channels).channelIds).toEqual({ 'field notes ': 'one' })
    })

    it('waits for the person when dates can be read two ways', () => {
        const file = csvFileFrom(source, { ...found, dateFormatAmbiguous: true }, channels)
        expect(canBeRead(file)).toBe(false)
        expect(canBeRead({ ...file, dateFormat: 'eu' })).toBe(true)
    })

    it('needs a column for the text', () => {
        expect(canBeRead(withColumn(csvFileFrom(source, found, []), 'text', null))).toBe(false)
    })

    it('gives a column to one field only', () => {
        const file = withColumn(csvFileFrom(source, found, []), 'title', 'Message')
        expect(file.mapping.title).toBe('Message')
        expect(file.mapping.text).toBeNull()
        expect(file.mapping.scheduledAt).toBe('When')
    })

    it('keeps what was made when another attempt is needed', () => {
        const first = withResult(csvFileFrom(source, found, []), {
            dryRun: false,
            createdCount: 1,
            failedCount: 1,
            rows: [row(2, 'created'), row(3, 'error')],
        })
        expect(first.importId).toBe('same')
        expect(rowsInOrder(first.settled, [row(3, 'valid')]).map(one => one.status)).toEqual([
            'created',
            'valid',
        ])
    })
})
