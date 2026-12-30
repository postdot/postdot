// cspell:ignore Thème fuseau
import { describe, expect, it } from 'bun:test'

import { findPlaces, placeKeys } from './settings-search'
import { studioMessage, type StudioMessageKey } from './studio-messages'

const words = (locale: 'en' | 'fr' | 'ar') => (key: StudioMessageKey) =>
    studioMessage(locale, key, {}, String)
const titles = (query: string, locale: 'en' | 'fr' | 'ar' = 'fr', isAdministrator = true) =>
    findPlaces({ isAdministrator, hasSources: true }, query, words(locale), words('en'))

/** What Studio has and a phone does not: a web app to install, and pages the phone names otherwise. */
const studioOnly = new Set([
    'preferences_install_title',
    'preferences_install_description',
    'preferences_display_title',
    'nav_preferences_general',
    'nav_preferences_account',
    'search_aliases_account',
    'account_profile',
    'search_aliases_section_profile',
    'help_learn_title',
    'search_aliases_section_help_learn',
    'help_community_title',
    'search_aliases_section_help_community',
    'nav_workspace_administration',
    'nav_instance_access',
    'access_members_title',
    'nav_instance_diagnostics',
    'smtp_title',
])

describe('the settings the search finds', () => {
    it('finds the theme by its values, in the language of the app or in English', () => {
        for (const query of ['sombre', 'clair', 'dark', 'light', 'theme', 'Thème'])
            expect(titles(query)[0]?.control, query).toBe('appearance')
        expect(titles('langue')[0]?.control).toBe('language')
        expect(titles('language')[0]?.control).toBe('language')
        expect(titles('dark', 'ar')[0]?.control).toBe('appearance')
    })

    it('finds Home by its phone and Studio names and by the work that needs you', () => {
        for (const query of ['Home', 'Overview', 'Needs you'])
            expect(titles(query, 'en')[0]?.href, query).toBe('/(tabs)')
        expect(titles('calendar', 'en')[0]?.href).toBe('/planning')
    })

    it('opens a page at its section', () => {
        expect(titles('fuseau')[0]?.href as string).toBe(
            '/project-settings?section=project_timezone_title'
        )
    })

    it('keeps the installation for its administrators', () => {
        const contexts = (administrator: boolean) =>
            titles('smtp', 'en', administrator).map(({ context }) => context)
        expect(contexts(true)).toContain('Installation')
        expect(contexts(false)).toEqual([])
    })

    it('lists every page before anything is typed', () => {
        const all = titles('')
        expect(all.length).toBeGreaterThan(20)
        expect(all.every(({ control }) => control === null)).toBe(true)
    })

    it('knows every setting of Studio', async () => {
        const source = await Bun.file(
            new URL('../../../web/src/lib/settings-search.ts', import.meta.url)
        ).text()
        const missing = [...source.matchAll(/(?:title|keywords): m\.(\w+)/g)]
            .map(match => match[1]!)
            .filter(key => !placeKeys.has(key as StudioMessageKey) && !studioOnly.has(key))
        expect(missing).toEqual([])
    })
})
