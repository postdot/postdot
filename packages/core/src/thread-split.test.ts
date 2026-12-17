import { describe, expect, it } from 'bun:test'

import { countGraphemes, type TextMeasure } from './text-fold'
import { splitThreadText } from './thread-split'

/** The destination's own counting: graphemes here, so every locale is measured the same way. */
function measure(limit: number): TextMeasure {
    return { count: countGraphemes, unit: 'graphemes', limit }
}

const fits = (parts: readonly string[], limit: number) =>
    parts.every(part => countGraphemes(part) <= limit)

describe('splitting a text into thread messages', () => {
    it('takes no action on a text the destination already publishes', () => {
        expect(splitThreadText('Short enough.', { measure: measure(280) })).toBeNull()
        expect(splitThreadText('', { measure: measure(280) })).toBeNull()
    })

    it('ends every part at a sentence boundary in English', () => {
        const text =
            'We shipped the new composer this week. It previews each channel where that channel cuts. The queue is next. Splitting finishes the release.'
        const parts = splitThreadText(text, { measure: measure(60) })

        expect(parts).not.toBeNull()
        expect(fits(parts!, 60)).toBe(true)
        expect(parts!.every(part => /[.!?]$/.test(part))).toBe(true)
        expect(parts!.join(' ')).toBe(text)
    })

    it('falls back to word boundaries when a sentence alone is too long', () => {
        const sentence =
            'This single sentence keeps going well past any reasonable limit because it lists every channel the release touches and every rule each of them applies'
        const parts = splitThreadText(sentence, { measure: measure(40) })

        expect(parts).not.toBeNull()
        expect(fits(parts!, 40)).toBe(true)
        // No part ends mid-word: the last word of each part is a whole word of the source.
        for (const part of parts!) expect(sentence).toContain(part)
        expect(parts!.join(' ')).toBe(sentence)
    })

    it('keeps French punctuation and accents whole', () => {
        const text =
            // cspell:disable-next-line
            'Le compositeur prévisualise désormais chaque canal. Il coupe exactement là où la plateforme coupe : « Voir plus » apparaît au bon endroit. La file d’attente arrive ensuite.'
        const parts = splitThreadText(text, { measure: measure(70) })

        expect(parts).not.toBeNull()
        expect(fits(parts!, 70)).toBe(true)
        expect(parts!.join(' ')).toBe(text)
        expect(parts!.every(part => !part.endsWith(' '))).toBe(true)
    })

    it('splits Arabic at its own question and sentence marks', () => {
        const text =
            // cspell:disable-next-line
            'نشرنا المحرر الجديد هذا الأسبوع. هل رأيت المعاينة التي تعرض كل قناة كما تعرضها المنصة؟ الفريق يعمل الآن على الطابور. هذا الإصدار يكمل العمل.'
        const parts = splitThreadText(text, { measure: measure(60) })

        expect(parts).not.toBeNull()
        expect(fits(parts!, 60)).toBe(true)
        expect(parts!.join(' ')).toBe(text)
        expect(parts!.some(part => part.endsWith('؟') || part.endsWith('.'))).toBe(true)
    })

    it('splits Japanese without spaces and at its own sentence mark', () => {
        const text =
            '今週、新しいコンポーザーを公開しました。各チャネルの切れ目どおりにプレビューできます。次はキューです。分割でリリースが完了します。'
        const parts = splitThreadText(text, { measure: measure(30) })

        expect(parts).not.toBeNull()
        expect(fits(parts!, 30)).toBe(true)
        expect(parts!.join('')).toBe(text)
        expect(parts!.every(part => part.endsWith('。'))).toBe(true)
    })

    it('never cuts inside a URL, mention or hashtag', () => {
        const text =
            // cspell:disable-next-line
            'Read the release notes at https://postdot.example/releases/0.8.0/thread-composition and reply to @avery with the hashtag #threadian because the address must stay whole.'
        const parts = splitThreadText(text, { measure: measure(70) })

        expect(parts).not.toBeNull()
        const url = 'https://postdot.example/releases/0.8.0/thread-composition'
        expect(parts!.some(part => part.includes(url))).toBe(true)
        expect(parts!.filter(part => part.includes('https://'))).toHaveLength(1)
        expect(parts!.join(' ')).toBe(text)
    })

    it('measures emoji as the destination counts them and never splits one', () => {
        const family = '👨‍👩‍👧‍👦'
        const text = `Release day ${family} ${family} is here. The preview finally tells the truth ${family}. The queue follows next week ${family}.`
        const parts = splitThreadText(text, { measure: measure(45) })

        expect(parts).not.toBeNull()
        expect(fits(parts!, 45)).toBe(true)
        // A part boundary never lands inside the family emoji.
        for (const part of parts!) {
            expect((part.match(/‍/gu) ?? []).length % 3).toBe(0)
        }
        expect(parts!.join(' ')).toBe(text)
    })

    it('refuses to split when one token is longer than the limit', () => {
        const text = `See https://postdot.example/${'a'.repeat(80)} now and again tomorrow.`
        expect(splitThreadText(text, { measure: measure(40) })).toBeNull()
    })

    it('refuses more parts than the destination takes', () => {
        const text = Array.from({ length: 12 }, (_, index) => `Sentence number ${index}.`).join(' ')
        expect(splitThreadText(text, { measure: measure(20), maxParts: 4 })).toBeNull()
        expect(splitThreadText(text, { measure: measure(20), maxParts: 24 })).not.toBeNull()
    })

    it('counts with the destination’s own rule, not with characters', () => {
        // A weighted rule counts a URL as 23, so this text fits two messages of 40 and not one.
        const weighted: TextMeasure = {
            count: text => (text.includes('https://') ? text.length - 60 + 23 : text.length),
            unit: 'weighted',
            limit: 40,
        }
        const text =
            'Read https://postdot.example/releases/0.8.0 today. The queue follows next week.'
        const parts = splitThreadText(text, { measure: weighted })
        expect(parts).not.toBeNull()
        expect(parts!.every(part => weighted.count(part)! <= 40)).toBe(true)
    })
})
