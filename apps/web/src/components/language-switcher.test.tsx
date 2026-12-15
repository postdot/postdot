// cspell:words Français العربية
import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { locales } from '@/paraglide/runtime.js'

import { LanguageLabel, languageFlags, languageLabels } from './language-switcher'

/**
 * What a screen reader reads: the markup without any `aria-hidden` subtree, which is the
 * only place a decorative flag may live (ADR-103, owner decision 2026-12-15). Subtrees are
 * removed nesting-aware, so a flag wrapper that itself contains elements still counts.
 */
function accessibleText(html: string): string {
    let text = ''
    let rest = html
    for (;;) {
        const open = /<([a-z][\w-]*)([^>]*)aria-hidden="true"[^>]*>/.exec(rest)
        if (!open) {
            text += rest
            break
        }
        text += rest.slice(0, open.index)
        const tag = open[1]
        const tags = new RegExp(`</?${tag}(?:\\s[^>]*)?>`, 'g')
        tags.lastIndex = open.index + open[0].length
        let depth = 1
        let end = rest.length
        let match: RegExpExecArray | null
        while ((match = tags.exec(rest)) !== null) {
            depth += match[0].startsWith('</') ? -1 : 1
            if (depth === 0) {
                end = match.index + match[0].length
                break
            }
        }
        rest = rest.slice(end)
    }
    return text.replace(/<[^>]+>/g, '').trim()
}

describe('language selector flags', () => {
    test('every shipped locale has a flag and a native name', () => {
        expect(Object.keys(languageFlags).sort()).toEqual([...locales].sort())

        for (const locale of locales) {
            const html = renderToStaticMarkup(<LanguageLabel locale={locale} />)
            // Emoji flags render as regional-indicator letters on Windows; the flag must
            // never come back as emoji text.
            expect(html).not.toMatch(/\p{Regional_Indicator}/u)
            expect(languageLabels[locale]().length).toBeGreaterThan(0)
        }
    })

    test('the flag is hidden from assistive technology, so the accessible name is the native name', () => {
        for (const locale of locales) {
            const html = renderToStaticMarkup(<LanguageLabel locale={locale} />)

            expect(html).toContain('aria-hidden="true"')
            expect(accessibleText(html)).toBe(languageLabels[locale]())
        }
    })
})
