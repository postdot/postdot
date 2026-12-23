import { describe, expect, mock, test } from 'bun:test'

mock.module('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: {} }))
const { commonType, wordsOf } = await import('./share')

describe('sharing with other apps', () => {
    test('files leave under one type, as narrow as they allow', () => {
        expect(commonType(['image/png'])).toBe('image/png')
        expect(commonType(['image/png', 'image/jpeg', 'image/png'])).toBe('image/*')
        expect(commonType(['image/png', 'video/mp4'])).toBe('*/*')
    })

    test('a shared page keeps its title once', () => {
        expect(wordsOf('https://example.test/a', 'A morning at sea')).toBe(
            'A morning at sea\nhttps://example.test/a'
        )
        expect(wordsOf('A morning at sea https://example.test/a', 'A morning at sea')).toBe(
            'A morning at sea https://example.test/a'
        )
        expect(wordsOf('', '  ')).toBe('')
    })
})
