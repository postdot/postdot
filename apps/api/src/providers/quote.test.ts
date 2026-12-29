import { describe, expect, it } from 'bun:test'

import { blueskyChannelProfileValidationAdapter } from '@postdot/bluesky'
import {
    ChannelProfileCompiler,
    DomainInvariantError,
    applySourceContentToTarget,
} from '@postdot/core'
import { linkedinChannelProfileValidationAdapter } from '@postdot/linkedin'
import { mastodonChannelProfileValidationAdapter } from '@postdot/mastodon'
import { X_QUOTE_POSTS_OFF_MESSAGE, xChannelProfileValidationAdapter } from '@postdot/x'

import { createQuoteValidation } from './quote-validation'
import { serverProviders } from './registry'

const quoteProviders = serverProviders.filter(provider => 'quote' in provider)

describe('native quote capability', () => {
    it('is declared by exactly the four providers whose APIs publish quotes', () => {
        expect(quoteProviders.map(provider => provider.id).sort()).toEqual([
            'bluesky',
            'linkedin',
            'mastodon',
            'x',
        ])
        for (const provider of quoteProviders) {
            const schema = provider.profile.contentSchema as { properties: Record<string, unknown> }
            expect(schema.properties).toHaveProperty('quoteUrl')
        }
        // Only Mastodon lets the author choose who may quote the new post.
        expect(
            quoteProviders
                .filter(
                    provider =>
                        'quoteApprovalPolicy' in
                        (provider.profile.contentSchema as { properties: object }).properties
                )
                .map(provider => provider.id)
        ).toEqual(['mastodon'])
        expect(
            quoteProviders.filter(provider => 'available' in provider.quote).map(p => p.id)
        ).toEqual(['mastodon'])
        // Only X grants quotes on some API plans, so only X waits for the operator's opt-in.
        expect(
            quoteProviders.filter(provider => 'applicationOptIn' in provider.quote).map(p => p.id)
        ).toEqual(['x'])
    })

    const compiler = new ChannelProfileCompiler({
        validationAdapters: [
            blueskyChannelProfileValidationAdapter,
            linkedinChannelProfileValidationAdapter,
            mastodonChannelProfileValidationAdapter,
            xChannelProfileValidationAdapter,
        ],
    })
    for (const provider of quoteProviders) {
        it(`keeps the ${provider.id} quote when the source changes and refuses plain HTTP`, () => {
            const compiled = compiler.compile(provider.profile)
            if (!compiled.ok) throw new Error('Profile did not compile')
            // Channel rules start from the shipped profile, so its schema must stay editable.
            const custom = compiler.compile({ ...provider.profile, origin: 'custom' })
            expect(
                custom.ok ? [] : custom.issues.filter(issue => issue.path.includes('quote'))
            ).toEqual([])
            const text = provider.id === 'linkedin' ? 'commentary' : 'text'
            const content = { [text]: 'Look', media: [], quoteUrl: 'https://example.com/a' }
            expect(
                compiled.value.validate({ ...content, quoteUrl: 'http://x.com/a/status/1' }).ok
            ).toBe(false)
            const adapted = applySourceContentToTarget(
                { body: { text: 'Edited', format: 'plain_text' }, media: [] },
                provider.profile,
                content
            )
            expect(adapted.quoteUrl).toBe('https://example.com/a')
        })
    }
})

type Connection = {
    state: string
    providerId: string
    credentialId: string
    endpointUrl: string | null
    externalAccountId: string
}

function validation(
    connection: Connection | null,
    routes: Record<string, () => Response> = {},
    application: { state: string; quotePostsEnabled: boolean } | null = {
        state: 'active',
        quotePostsEnabled: true,
    },
    executionMode: 'automatic' | 'manual' = 'automatic'
) {
    const requests: string[] = []
    const manual = {
        getChannelProfileState: async () => ({
            channel: { executionMode },
            active: { profile: { execution: { kind: 'built_in' } } },
        }),
    }
    const publisher = {
        publisherStore: { getPublisherConnection: async () => connection },
        credentialStore: {
            resolvePublisherCredentialSecrets: async () => ({ accessToken: 'token' }),
            getPublisherCredential: async () => ({ providerApplicationId: 'application' }),
        },
        providerApplicationStore: {
            getProviderApplicationConfiguration: async (id: string) =>
                id === 'application' ? application : null,
        },
        quoteNetworkFetcher: async (input: URL) => {
            requests.push(input.href)
            const route = routes[`${input.origin}${input.pathname}`]
            if (!route) throw new Error(`Unexpected request ${input.href}`)
            return route()
        },
    }
    return { requests, quotes: createQuoteValidation(manual as never, publisher as never) }
}

const connection = (providerId: string, endpointUrl: string | null = null): Connection => ({
    state: 'active',
    providerId,
    credentialId: 'credential',
    endpointUrl,
    externalAccountId: '42',
})

async function refusal(promise: Promise<unknown>) {
    const error = await promise.then(
        () => null,
        (caught: unknown) => caught
    )
    expect(error).toBeInstanceOf(DomainInvariantError)
    return (error as DomainInvariantError).message
}

describe('quote checks before scheduling', () => {
    it('ignores content without a quote', async () => {
        const { quotes } = validation(null)
        await quotes.checkContent('project', 'channel', 'user', { text: 'Plain' })
    })

    it('leaves a quote alone on a channel published by hand (GH #146)', async () => {
        const { quotes, requests } = validation(null, {}, null, 'manual')
        await quotes.checkContent('project', 'channel', 'user', {
            quoteUrl: 'https://x.com/a/status/1',
        })
        expect(requests).toEqual([])
    })

    it('requires a connected account on a provider that quotes', async () => {
        expect(
            await refusal(
                validation(null).quotes.checkContent('project', 'channel', 'user', {
                    quoteUrl: 'https://x.com/a/status/1',
                })
            )
        ).toContain('Connect the channel account')
        expect(
            await refusal(
                validation(connection('discord')).quotes.checkContent(
                    'project',
                    'channel',
                    'user',
                    {
                        quoteUrl: 'https://x.com/a/status/1',
                    }
                )
            )
        ).toContain('does not support native quotes')
    })

    it('refuses combinations and unresolvable targets with the platform reason', async () => {
        expect(
            await refusal(
                validation(connection('mastodon', 'https://social.example')).quotes.checkContent(
                    'project',
                    'channel',
                    'user',
                    { quoteUrl: 'https://social.example/@a/1', media: [{ assetId: 'm' }] }
                )
            )
        ).toContain('cannot include attachments')
        expect(
            await refusal(
                validation(connection('mastodon', 'https://social.example')).quotes.checkContent(
                    'project',
                    'channel',
                    'user',
                    { quoteUrl: 'https://social.example/@a/1', visibility: 'direct' }
                )
            )
        ).toContain('cannot be a private mention')
        const old = validation(connection('mastodon', 'https://social.example'), {
            'https://social.example/api/v2/instance': () =>
                Response.json({ api_versions: { mastodon: 6 } }),
        })
        expect(
            await refusal(
                old.quotes.checkContent('project', 'channel', 'user', {
                    quoteUrl: 'https://social.example/@a/1',
                })
            )
        ).toContain('4.5 or later')
    })

    it('accepts a resolvable target', async () => {
        const { quotes, requests } = validation(connection('x'))
        await quotes.checkContent('project', 'channel', 'user', {
            text: 'Quote',
            quoteUrl: 'https://x.com/a/status/1',
        })
        // X is not read: it answers for the quote at publication.
        expect(requests).toEqual([])
    })

    it('reports a server that cannot publish quotes on the editor only for that profile', async () => {
        const mastodon = quoteProviders.find(provider => provider.id === 'mastodon')!
        const { quotes, requests } = validation(connection('mastodon', 'https://social.example'), {
            'https://social.example/api/v2/instance': () =>
                Response.json({ api_versions: { mastodon: 6 } }),
        })
        expect(
            await quotes.availability(
                'project',
                'channel',
                'user',
                mastodon.profile.execution as never
            )
        ).toBe('server_unsupported')
        await quotes.availability('project', 'channel', 'user', mastodon.profile.execution as never)
        // Editor reads reuse the server's answer instead of asking on every load.
        expect(requests).toEqual(['https://social.example/api/v2/instance'])
        expect(
            await quotes.availability('project', 'channel', 'user', {
                kind: 'built_in',
                contractId: 'mastodon',
                revision: 'status-v4',
            })
        ).toBeUndefined()
        const unreachable = validation(connection('mastodon', 'https://social.example'), {
            'https://social.example/api/v2/instance': () => new Response(null, { status: 502 }),
        })
        expect(
            await unreachable.quotes.availability(
                'project',
                'channel',
                'user',
                mastodon.profile.execution as never
            )
        ).toBeUndefined()
    })

    it('refuses an X quote while the X application has quote posts off', async () => {
        for (const application of [
            { state: 'active', quotePostsEnabled: false },
            { state: 'disabled', quotePostsEnabled: true },
            null,
        ]) {
            const { quotes } = validation(connection('x'), {}, application)
            expect(
                await refusal(
                    quotes.checkContent('project', 'channel', 'user', {
                        text: 'Quote',
                        quoteUrl: 'https://x.com/a/status/1',
                    })
                )
            ).toBe(X_QUOTE_POSTS_OFF_MESSAGE)
        }
    })

    it('reports the X plan opt-in on the editor of the profiles that quote only', async () => {
        const x = quoteProviders.find(provider => provider.id === 'x')!
        const off = validation(connection('x'), {}, { state: 'active', quotePostsEnabled: false })
        expect(
            await off.quotes.availability(
                'project',
                'channel',
                'user',
                x.profile.execution as never
            )
        ).toBe('plan_unavailable')
        // A channel on earlier rules that already quote gets the same answer.
        for (const [revision, answer] of [
            ['post-v3', 'plan_unavailable'],
            ['post-v2', undefined],
        ] as const)
            expect(
                await off.quotes.availability('project', 'channel', 'user', {
                    kind: 'built_in',
                    contractId: 'x',
                    revision,
                })
            ).toBe(answer)
        const on = validation(connection('x'))
        expect(
            await on.quotes.availability('project', 'channel', 'user', x.profile.execution as never)
        ).toBeUndefined()
        expect(on.requests).toEqual([])
    })
})
