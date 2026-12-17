import { describe, expect, test } from 'bun:test'

import type { ProviderApplicationConfiguration } from '@postdot/db'

import { buildProviderSetupChecklist } from './checklist'

function application(
    overrides: Partial<ProviderApplicationConfiguration> & { providerId: string }
): ProviderApplicationConfiguration {
    return {
        id: `application-${overrides.providerId}`,
        name: `${overrides.providerId} application`,
        clientId: 'client-id',
        clientMetadataUrl: null,
        handleResolver: null,
        quotePostsEnabled: false,
        meteredReadsEnabled: false,
        communityManagementEnabled: false,
        memberFeedReadEnabled: false,
        oauthMode: null,
        state: 'active',
        isDefault: true,
        createdByUserId: 'user-1',
        hasClientSecret: true,
        createdAt: 0,
        updatedAt: 0,
        ...overrides,
    }
}

function row(providerId: string, input: Parameters<typeof buildProviderSetupChecklist>[0]) {
    const found = buildProviderSetupChecklist(input).providers.find(
        provider => provider.providerId === providerId
    )
    if (found === undefined) throw new Error(`No checklist row for ${providerId}`)
    return found
}

describe('provider setup checklist states', () => {
    test('reports a platform without a saved application as not set up', () => {
        const x = row('x', { applications: [], publicUrl: 'https://postdot.example' })
        expect(x.state).toBe('not_set_up')
        expect(x.callbackUrl).toBe('https://postdot.example/api/oauth/x/callback')
        expect(x.application).toBeNull()
    })

    test('reports a saved application on a usable public address as ready', () => {
        const x = row('x', {
            applications: [application({ providerId: 'x' })],
            publicUrl: 'https://postdot.example',
        })
        expect(x.state).toBe('ready')
        expect(x.application?.id).toBe('application-x')
    })

    test('counts an application supplied by the deployment as configured', () => {
        const x = row('x', {
            applications: [],
            deploymentProviders: ['x'],
            publicUrl: 'https://postdot.example',
        })
        expect(x.state).toBe('ready')
        expect(x.application).toBeNull()
    })

    test('asks for the callback when the public address is missing or loopback', () => {
        const configured = [application({ providerId: 'instagram' })]
        expect(
            row('instagram', { applications: configured, publicUrl: undefined }).state
        ).toBe('needs_callback')
        expect(
            row('instagram', { applications: configured, publicUrl: 'http://localhost:3000' })
                .callbackUrl
        ).toBe('http://localhost:3000/api/oauth/instagram/callback')
        expect(
            row('instagram', { applications: configured, publicUrl: 'http://localhost:3000' })
                .state
        ).toBe('needs_callback')
        expect(
            row('instagram', { applications: configured, publicUrl: 'http://postdot.example' })
                .state
        ).toBe('needs_callback')
    })

    test('keeps a subdirectory deployment inside the callback', () => {
        const linkedin = row('linkedin', {
            applications: [application({ providerId: 'linkedin' })],
            publicUrl: 'https://postdot.example/postdot/',
        })
        expect(linkedin.callbackUrl).toBe(
            'https://postdot.example/postdot/api/oauth/linkedin/callback'
        )
    })

    test('asks for review where the platform requires it and the application has not recorded it', () => {
        expect(
            row('linkedin', {
                applications: [application({ providerId: 'linkedin' })],
                publicUrl: 'https://postdot.example',
            }).state
        ).toBe('needs_review')
        expect(
            row('linkedin', {
                applications: [
                    application({ providerId: 'linkedin', communityManagementEnabled: true }),
                ],
                publicUrl: 'https://postdot.example',
            }).state
        ).toBe('ready')
    })

    test('states a conditional review in words instead of an unprovable state', () => {
        const facebook = row('facebook', {
            applications: [application({ providerId: 'facebook' })],
            publicUrl: 'https://postdot.example',
        })
        expect(facebook.review).toBe('conditional')
        expect(facebook.state).toBe('ready')
    })

    test('reads a token platform from its connected channels', () => {
        expect(
            row('reddit', {
                applications: [],
                publicUrl: 'https://postdot.example',
                connectedChannelCounts: {},
            }).state
        ).toBe('not_set_up')
        const connected = row('reddit', {
            applications: [],
            publicUrl: undefined,
            connectedChannelCounts: { reddit: 2 },
        })
        expect(connected.state).toBe('ready')
        expect(connected.connectedChannelCount).toBe(2)
        // No installation callback exists for the token flow, so a broken
        // public address does not block it.
        expect(connected.callbackUrl).toBeNull()
    })

    test('ignores a disabled application', () => {
        expect(
            row('x', {
                applications: [application({ providerId: 'x', state: 'disabled' })],
                publicUrl: 'https://postdot.example',
            }).state
        ).toBe('not_set_up')
    })

    test('shows each platform the scopes its package requests', () => {
        const rows = buildProviderSetupChecklist({
            applications: [],
            publicUrl: 'https://postdot.example',
        }).providers
        const threads = rows.find(provider => provider.providerId === 'threads')
        expect(threads?.scopes).toEqual(['threads_basic', 'threads_content_publish'])
        expect(threads?.guide).toBe('threads')
    })
})
