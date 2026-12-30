import { expect, test } from 'bun:test'

import type { ProviderDefinition } from './contract'
import { providerMeta, providerMetaTable } from './meta'
import { createProviderRegistry, installedProviders, providerRegistry } from './registry'

const synthetic: ProviderDefinition = {
    id: 'synthetic',
    name: 'Synthetic',
    profileLabel: () => 'Synthetic profile',
    editor: 'plain',
    loadConnection: async () => ({ default: () => null }),
    accountLabel: connection => connection.externalAccountId,
    preview: { layout: 'message', accountDriven: false },
    fields: [
        {
            kind: 'provider:synthetic:choice',
            path: '/choice',
            label: () => 'Choice',
            supports: () => true,
            loadControl: async () => ({ default: () => null }),
            summarize: value => String(value),
        },
    ],
    textLimit: () => 42,
}

test('a synthetic provider adds connection, authoring and preview through one registration', async () => {
    const registry = createProviderRegistry([...installedProviders, synthetic])
    const selected = registry.forExecution({
        kind: 'built_in',
        contractId: 'synthetic',
    })
    expect(selected).toBe(synthetic)
    expect(await selected!.loadConnection()).toHaveProperty('default')
    expect(selected!.fields![0]!.summarize('chosen')).toBe('chosen')
    expect(selected!.textLimit!({})).toBe(42)
    expect(selected!.preview.layout).toBe('message')
    expect(providerRegistry.get('synthetic')).toBeUndefined()
    expect(registry.forExecution({ kind: 'manual' })).toBeUndefined()
    expect(registry.forExecution({ kind: 'declarative_http' })).toBeUndefined()
    expect(registry.get('uninstalled')).toBeUndefined()
})

test('registration rejects duplicate or blank identities before rendering', () => {
    expect(() => createProviderRegistry([synthetic, synthetic])).toThrow('unique')
    expect(() => createProviderRegistry([{ ...synthetic, id: ' ' }])).toThrow('nonblank')
})

test('all twenty-seven installed modules retain their native presentation and configuration', () => {
    expect(new Set(installedProviders.map(provider => provider.id)).size).toBe(27)
    expect(
        installedProviders
            .filter(provider => 'application' in provider)
            .map(provider => provider.id)
            .sort()
    ).toEqual(['bluesky', 'facebook', 'instagram', 'linkedin', 'x', 'youtube'])
    expect(
        providerRegistry.get('bluesky')!.comments!.linkAllowed('https://user@bsky.app/post', null)
    ).toBe(false)
    expect(
        providerRegistry
            .get('mastodon')!
            .comments!.linkAllowed('https://elsewhere.test/post', 'https://social.test')
    ).toBe(false)
    expect(providerRegistry.get('bluesky')!.comments!.count('👨‍👩‍👧‍👦')).toBe(1)
})

test('four installed modules author native quotes and name the quoted author', () => {
    const quoting = installedProviders.filter(provider =>
        provider.fields?.some(field => field.path === '/quoteUrl')
    )
    expect(quoting.map(provider => provider.id).sort()).toEqual([
        'bluesky',
        'linkedin',
        'mastodon',
        'x',
    ])
    expect(quoting.every(provider => provider.quote !== undefined)).toBe(true)
    const author = (id: string, url: string) =>
        providerRegistry.get(id)!.quote!.author(new URL(url))
    expect(author('bluesky', 'https://bsky.app/profile/alice.bsky.social/post/3kq')).toBe(
        '@alice.bsky.social'
    )
    expect(author('x', 'https://x.com/postdot/status/1')).toBe('@postdot')
    expect(author('x', 'https://x.com/i/web/status/1')).toBeNull()
    expect(author('mastodon', 'https://social.example/@alice/1')).toBe('@alice@social.example')
    expect(author('mastodon', 'https://social.example/@bob@other.example/1')).toBe(
        '@bob@other.example'
    )
    expect(author('linkedin', 'https://www.linkedin.com/feed/update/urn:li:share:1')).toBeNull()
    // Mastodon explains a server without quotes, X an application without the quote setting.
    expect(
        quoting.filter(provider => provider.quote?.unavailable).map(provider => provider.id)
    ).toEqual(['mastodon', 'x'])
    const field = providerRegistry.get('x')!.fields!.find(item => item.path === '/quoteUrl')!
    expect(field.summarize('https://x.com/postdot/status/1?s=20')).toBe('x.com/postdot/status/1')
    expect(
        field.supports({ execution: { kind: 'built_in', contractId: 'x', revision: 'post-v3' } })
    ).toBe(true)
    expect(
        field.supports({ execution: { kind: 'built_in', contractId: 'x', revision: 'post-v2' } })
    ).toBe(false)
})

test('the lightweight meta table matches every installed provider identity', () => {
    expect(providerMetaTable.map(meta => meta.id)).toEqual(
        installedProviders.map(provider => provider.id)
    )
    for (const provider of installedProviders) {
        const meta = providerMeta(provider.id)
        expect(meta).toBeDefined()
        expect(meta!.name).toBe(provider.name)
        expect(meta!.suggestedName).toBe(provider.suggestedName)
        expect(meta!.editor).toBe(provider.editor)
        expect(meta!.profileLabel()).toBe(provider.profileLabel())
    }
    expect(providerMeta('uninstalled')).toBeUndefined()
    expect(providerMeta(undefined)).toBeUndefined()
})

test('registers analytics and comment capabilities for the supported destinations', () => {
    expect(installedProviders.filter(provider => provider.analytics)).toHaveLength(8)
    expect(installedProviders.filter(provider => provider.comments)).toHaveLength(8)
    expect(
        installedProviders.filter(
            provider =>
                provider.comments &&
                !provider.comments.readOnly &&
                provider.comments.firstComment !== false
        )
    ).toHaveLength(5)
})
