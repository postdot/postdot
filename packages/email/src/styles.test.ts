import { describe, expect, test } from 'bun:test'

import { renderPostdotWeeklyDigestEmail } from './render'
import { emailFontFamily, emailSansFontFamily } from './styles'

/**
 * A mail client cannot load the Studio webfont (#491), and Arial has no Arabic to give: a stack
 * that does not name an Arabic face is what turned the Arabic digest into a calligraphic fallback.
 * These faces carry the script on Windows, Apple, Android, Gmail and Linux.
 */
describe('email font stacks', () => {
    test('names Arabic faces for the languages written in Arabic script', () => {
        for (const lang of ['ar', 'ar-EG', 'ur', 'ur-PK']) {
            expect(emailSansFontFamily(lang)).toContain('Noto Sans Arabic')
            expect(emailFontFamily(lang)).toContain('Tahoma')
            expect(emailFontFamily(lang)).not.toContain('Recursive')
        }
    })

    test('puts a Persian face first for Persian', () => {
        expect(emailSansFontFamily('fa').startsWith('Vazirmatn, Tahoma')).toBe(true)
        expect(emailFontFamily('fa').startsWith('Vazirmatn, Tahoma')).toBe(true)
    })

    test('keeps the Latin stacks for everyone else', () => {
        expect(emailSansFontFamily('en')).toBe('Arial, Helvetica, sans-serif')
        expect(emailSansFontFamily('fr')).toBe('Arial, Helvetica, sans-serif')
        expect(emailFontFamily('en')).toContain('Recursive Variable')
        expect(emailSansFontFamily(undefined)).toBe('Arial, Helvetica, sans-serif')
    })

    test('writes an Arabic digest right to left in an Arabic stack', async () => {
        // cspell:disable
        const rendered = await renderPostdotWeeklyDigestEmail({
            email: 'avery.morgan@example.test',
            heading: 'ملخّص أسبوعي',
            range: '٧ ديسمبر – ١٣ ديسمبر',
            empty: null,
            sections: [{ title: 'نُشر', lines: ['٦ منشورات'] }],
            action: 'افتح الأداء',
            actionURL: 'https://studio.example.test/dashboard/projects/one/performance',
            footer: 'لقد فعّلت الملخّص الأسبوعي لهذا المشروع.',
            lang: 'ar',
            dir: 'rtl',
        })
        // cspell:enable
        expect(rendered.html).toContain('dir="rtl"')
        expect(rendered.html).toContain('Noto Sans Arabic')
        expect(rendered.html).not.toContain('Recursive')
    })
})
