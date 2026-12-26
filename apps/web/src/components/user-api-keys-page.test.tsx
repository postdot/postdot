import { expect, test } from 'bun:test'

import { capabilitiesForAutonomy } from '@postdot/core'
import { renderToStaticMarkup } from 'react-dom/server'

import type { UserApiKey } from '@/lib/api'

import {
    ApiKeyActionAccessFieldset,
    capabilityLabel,
    editableCapabilities,
    newKeyRights,
    rightsOfKey,
    rightsToSend,
} from './user-api-keys-actions'
import { ApiKeyDetails } from './user-api-keys-page'

test('exposes API key capabilities with non-empty labels', () => {
    expect(editableCapabilities).toEqual(
        expect.arrayContaining([
            'project:access_manage',
            'publication:approve',
            'publication:delete',
            'publication:permanently_delete',
            'publication:remove_remote',
            'webhook:manage',
            'workspace:manage',
            'api_key:manage',
            'instance:admin',
            'conversation:read',
            'memory:read',
            'memory:write',
            'guidelines:read',
            'guidelines:write',
        ])
    )
    for (const capability of editableCapabilities) {
        expect(capabilityLabel(capability).length).toBeGreaterThan(0)
    }
})

test('renders admin-role gating, all-projects requirement, and single-sentence anti-escalation notice without unexplained badges', () => {
    const restrictedMemberHtml = renderToStaticMarkup(
        <ApiKeyActionAccessFieldset
            isInstanceAdmin={false}
            onChange={() => {}}
            projectScope="selected"
            rights={{
                level: 'selected',
                administration: false,
                selected: ['workspace:manage', 'api_key:manage'],
            }}
        />
    )

    expect(restrictedMemberHtml).not.toContain('Elevated')
    expect(restrictedMemberHtml).not.toContain('Sensitive')
    expect(restrictedMemberHtml).toContain('Requires installation administrator role')
    expect(restrictedMemberHtml).toContain('disabled=""')
    expect(restrictedMemberHtml).toContain('All projects')
    expect(restrictedMemberHtml).toContain('A key can never do more than you can.')

    const adminAllHtml = renderToStaticMarkup(
        <ApiKeyActionAccessFieldset
            isInstanceAdmin={true}
            onChange={() => {}}
            projectScope="all"
            rights={{ level: 'full', administration: true, selected: [] }}
        />
    )

    expect(adminAllHtml).toContain('A key can never do more than you can.')
    expect(adminAllHtml).not.toContain('Requires installation administrator role')
})

test('a key opens on the level it was made with, and an older one on its own list', () => {
    for (const administration of [false, true])
        for (const level of ['drafts', 'asks', 'full'] as const)
            expect(
                rightsOfKey({
                    actionAccess: [
                        ...(capabilitiesForAutonomy(level, administration) ?? editableCapabilities),
                    ],
                }).level
            ).toBe(level === 'full' && administration ? 'selected' : level)
    expect(rightsOfKey({ actionAccess: 'all' })).toMatchObject({
        level: 'full',
        administration: true,
    })
    const older = rightsOfKey({ actionAccess: ['project:read', 'publication:manage'] })
    expect(older.level).toBe('selected')
    expect(rightsToSend(older)).toEqual({ actionAccess: ['project:read', 'publication:manage'] })
    expect(rightsToSend(newKeyRights)).toEqual({ autonomy: 'asks', administration: false })
})

test('API key details render chips and labelled meta instead of one joined sentence', () => {
    const apiKey = {
        actionAccess: ['project:read', 'publication:manage'],
        expiresAt: null,
        id: 'key-1',
        lastClient: null,
        lastUsedAt: null,
        name: 'Claude Code (quick start)',
        origin: 'quick-start',
        projectAccess: 'all',
    } as unknown as UserApiKey
    const html = renderToStaticMarkup(
        <ApiKeyDetails apiKey={apiKey} locale="en" projectNames={new Map()} />
    )
    expect(html).toContain('All projects')
    expect(html).toContain('2 actions')
    expect(html).toContain('Never expires')
    expect(html).toContain('Never used')
    expect(html).not.toContain('All projects ·')
    expect(html).not.toContain('Never expires ·')
})

test('API key chips write one project and one action in the singular', () => {
    const apiKey = {
        actionAccess: ['project:read'],
        expiresAt: null,
        id: 'key-2',
        lastClient: null,
        lastUsedAt: null,
        name: 'Bounded key',
        origin: 'quick-start',
        projectAccess: ['project-1'],
    } as unknown as UserApiKey
    const html = renderToStaticMarkup(
        <ApiKeyDetails
            apiKey={apiKey}
            locale="en"
            projectNames={new Map([['project-1', 'Launch']])}
        />
    )
    expect(html).toContain('1 project')
    expect(html).toContain('1 action')
    expect(html).not.toContain('project(s)')
    expect(html).not.toContain('action(s)')
})
