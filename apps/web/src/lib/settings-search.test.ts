// cspell:words dictee courriel sombre
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { getLocale, overwriteGetLocale } from '@/paraglide/runtime.js'

import { loadLocale } from './i18n-store'
import { listSettingsPages, searchSettings, type SettingsViewer } from './settings-search'

const member: SettingsViewer = {
    isInstanceAdmin: false,
    projectId: 'project-1',
    projectRole: 'viewer',
    workspaceId: 'workspace-1',
    workspaceRole: 'member',
}
const administrator: SettingsViewer = {
    isInstanceAdmin: true,
    projectId: 'project-1',
    projectRole: 'owner',
    workspaceId: 'workspace-1',
    workspaceRole: 'owner',
}

function hrefs(viewer: SettingsViewer, query: string) {
    return searchSettings(viewer, query).map(result => result.href)
}

function anchors(viewer: SettingsViewer, query: string) {
    return hrefs(viewer, query).map(href => href.split('#')[1] ?? null)
}

describe('settings search', () => {
    test('finds a section by a synonym and links to its heading', () => {
        const [smtp] = searchSettings(administrator, 'smtp').filter(
            result => result.kind === 'section'
        )
        expect(smtp?.href).toBe(
            '/dashboard/settings/email?projectId=project-1&workspaceId=workspace-1#smtp-title'
        )
        expect(anchors(administrator, 'dictation')).toContain('transcription-settings-title')
        expect(anchors(administrator, 'keycloak')).toContain('sso-title')
        expect(anchors(administrator, 'zapier')).toContain('project-webhooks')
        expect(anchors(member, 'dark mode')).toContain('preferences-display')
    })

    test('lists a labs section only while its labs feature is on', () => {
        expect(anchors(administrator, 'tinyfish')).not.toContain('web-search-settings-title')
        expect(
            anchors({ ...administrator, enabledLabsFeatures: ['assistant-web-search'] }, 'tinyfish')
        ).toContain('web-search-settings-title')
    })

    test('matches every word, in any case, by word prefix', () => {
        expect(anchors(administrator, 'EMAIL SMTP')).toContain('smtp-title')
        expect(anchors(administrator, 'smtp zapier')).toEqual([])
        expect(searchSettings(administrator, 'xyz-nothing')).toEqual([])
    })

    test('lists only settings the viewer can open', () => {
        const memberHrefs = listSettingsPages(member).map(result => result.href)
        expect(memberHrefs.some(href => href.startsWith('/dashboard/settings/email'))).toBe(false)
        expect(memberHrefs.some(href => href.startsWith('/dashboard/settings/workspace'))).toBe(
            false
        )
        expect(memberHrefs.some(href => href.startsWith('/dashboard/preferences/account'))).toBe(
            true
        )
        expect(hrefs(member, 'smtp')).toEqual([])
        expect(anchors(member, 'webhooks')).not.toContain('project-webhooks')
        expect(anchors(member, 'danger')).toEqual([])
        expect(anchors(administrator, 'danger')).toEqual([
            'lifecycle-project-project-1',
            'lifecycle-workspace-workspace-1',
        ])
    })

    test('leaves project pages out when no project is selected', () => {
        const noProject = { ...administrator, projectId: null, projectRole: null }
        expect(
            listSettingsPages(noProject).some(result => result.href.includes('/projects/'))
        ).toBe(false)
        expect(anchors(noProject, 'time zone')).toEqual([])
    })

    test('finds the API keys page for connecting an agent', () => {
        expect(hrefs(member, 'connect agent')).toContain(
            '/dashboard/preferences/api-keys?projectId=project-1&workspaceId=workspace-1'
        )
        expect(hrefs(member, 'mcp oauth')).toContain(
            '/dashboard/preferences/api-keys?projectId=project-1&workspaceId=workspace-1'
        )
    })

    test('keeps product pages out of the settings scope', () => {
        const settingsOnly = listSettingsPages(member, { settingsOnly: true })
        expect(settingsOnly.every(result => result.settings)).toBe(true)
        expect(settingsOnly.some(result => result.href.endsWith('/calendar'))).toBe(false)
        expect(listSettingsPages(member).some(result => result.href.endsWith('/calendar'))).toBe(
            true
        )
    })
})

describe('settings search in French', () => {
    const previous = getLocale
    beforeAll(async () => {
        await loadLocale('fr')
        overwriteGetLocale(() => 'fr')
    })
    afterAll(() => overwriteGetLocale(previous))

    test('finds localized synonyms without accents', () => {
        expect(anchors(administrator, 'dictee')).toContain('transcription-settings-title')
        expect(anchors(administrator, 'courriel')).toContain('smtp-title')
        expect(anchors(member, 'theme sombre')).toContain('preferences-display')
    })
})
