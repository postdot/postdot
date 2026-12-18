import { describe, expect, it } from 'bun:test'

import { formatList } from './list-format'

describe('formatList', () => {
    it('keeps an empty or single part as it is', () => {
        expect(formatList('en', [])).toBe('')
        expect(formatList('en', ['', 'Bluesky'])).toBe('Bluesky')
    })

    it('writes the Arabic list separator', () => {
        const line = formatList('ar', ['Bluesky', 'غير متصلة'])
        expect(line).toContain('،')
        expect(line).not.toContain(', ')
    })

    it('keeps a Latin list on the Latin comma', () => {
        expect(formatList('fr', ['Bluesky', 'Non connecté'])).toBe('Bluesky, Non connecté')
    })

    it('writes the Japanese list separator', () => {
        expect(formatList('ja', ['Bluesky', '未接続'])).toBe('Bluesky、未接続')
    })
})
