import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { darkTheme, fontFor, lightTheme, RADIUS, RADIUS_SHEET } from './theme'

describe('fontFor', () => {
    it('defaults to the regular instance', () => {
        expect(fontFor()).toBe('HostGrotesk')
        expect(fontFor(400)).toBe('HostGrotesk')
    })

    it('resolves each used weight to its own static instance', () => {
        expect(fontFor(500)).toBe('HostGroteskMedium')
        expect(fontFor(600)).toBe('HostGroteskSemiBold')
        expect(fontFor(700)).toBe('HostGroteskBold')
        expect(new Set([fontFor(400), fontFor(500), fontFor(600), fontFor(700)]).size).toBe(4)
    })

    it('selects the bundled Arabic-script faces by locale, Studio wording (#491)', () => {
        expect(fontFor(400, 'ar')).toBe('NotoSansArabic')
        expect(fontFor(600, 'ar')).toBe('NotoSansArabicSemiBold')
        expect(fontFor(500, 'ur')).toBe('NotoSansArabicMedium')
        expect(fontFor(700, 'ur')).toBe('NotoSansArabicBold')
        expect(fontFor(400, 'fa')).toBe('Vazirmatn')
        expect(fontFor(600, 'fa')).toBe('VazirmatnSemiBold')
        expect(fontFor(700, 'fa')).toBe('VazirmatnBold')
        for (const locale of ['en', 'fr', 'de'] as const) {
            expect(fontFor(600, locale)).toBe('HostGroteskSemiBold')
        }
        expect(fontFor(600, undefined)).toBe('HostGroteskSemiBold')
    })
})

describe('palette', () => {
    // The Studio values, verbatim from packages/ui/src/styles/globals.css.
    it('matches Studio role for role in the light theme', () => {
        expect(lightTheme).toMatchObject({
            background: '#f4f4f4',
            surface: '#ffffff',
            recessed: '#ededed',
            selected: '#e4e4e4',
            border: '#e2e2e2',
            ink: '#1c1c1c',
            muted: '#666666',
            action: '#1c1c1c',
            actionInk: '#ffffff',
            accent: '#2457d6',
        })
    })

    it('matches Studio role for role in the dark theme', () => {
        expect(darkTheme).toMatchObject({
            background: '#171717',
            surface: '#202020',
            recessed: '#252525',
            selected: '#323232',
            border: '#2e2e2e',
            ink: '#f4f4f4',
            muted: '#aaaaaa',
            action: '#f4f4f4',
            actionInk: '#1c1c1c',
            accent: '#94b5ff',
        })
    })

    // One colour per place in both apps, so a person finds their way from one to the other.
    it('gives each destination the colour the web app gives it', () => {
        const css = readFileSync(join(import.meta.dir, '../../../web/src/styles.css'), 'utf8')
        const hues = {
            overview: 'slate',
            planning: 'blue',
            ideas: 'amber',
            inbox: 'rose',
            performance: 'teal',
            channels: 'violet',
            media: 'cyan',
            automations: 'green',
        } as const
        for (const [destination, hue] of Object.entries(hues)) {
            const values = [...css.matchAll(new RegExp(`--navigation-${hue}: (#[0-9a-f]{6})`, 'g'))]
            const name = destination as keyof typeof hues
            expect(values.map(match => match[1])).toEqual([
                lightTheme.destinations[name],
                darkTheme.destinations[name],
            ])
        }
    })

    it('takes the bright mark and the colours of the logo from the web app', () => {
        const css = readFileSync(
            join(import.meta.dir, '../../../../packages/ui/src/styles/globals.css'),
            'utf8'
        )
        const values = (name: string) =>
            [...css.matchAll(new RegExp(`--${name}: (#[0-9a-f]{6})`, 'g'))].map(match => match[1])
        const both = (name: 'highlight' | 'gestureAccent' | 'gestureSoft') => [
            lightTheme[name],
            darkTheme[name],
        ]
        expect(both('highlight')).toEqual(values('highlight'))
        expect(both('gestureAccent')).toEqual(values('gesture-accent'))
        expect(both('gestureSoft')).toEqual(values('gesture-soft'))
    })

    it('keeps every token defined in both themes', () => {
        expect(Object.keys(darkTheme).sort()).toEqual(Object.keys(lightTheme).sort())
    })
})

describe('corners', () => {
    it('has the one corner of Studio, and a larger one for the top of a sheet', async () => {
        const studio = await Bun.file(
            new URL('../../../../packages/ui/src/styles/globals.css', import.meta.url)
        ).text()
        expect(`${RADIUS}px`).toBe(/--radius: ([^;]+);/.exec(studio)![1]!)
        expect(RADIUS_SHEET).toBeGreaterThan(RADIUS)
    })

    it('has no loose corner in a screen', async () => {
        const allowed = /^(RADIUS|corner|useButtonCorner\(\)|0|radius|circle\(.+)$/
        const loose: string[] = []
        for await (const path of new Bun.Glob('**/*.tsx').scan(`${import.meta.dir}/..`)) {
            // Posts are drawn as their network draws them.
            if (path.endsWith('PostPreview.tsx')) continue
            const source = await Bun.file(`${import.meta.dir}/../${path}`).text()
            for (const [, value] of source.matchAll(
                /\b(?:border\w*Radius|cornerRadius)(?:: |=\{)([^,\n]+?)(?=[,}\n]| \})/g
            ))
                for (const part of value!.replace(/^.* \? /, '').split(' : '))
                    if (
                        !allowed.test(part) &&
                        !(part === 'RADIUS_SHEET' && path.endsWith('/BottomSheet.tsx'))
                    )
                        loose.push(`${path}: ${value}`)
        }
        expect(loose).toEqual([])
    })
})
