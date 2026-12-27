import { expect, test } from 'bun:test'

import { applicationPlatforms } from '../../../mobile/src/lib/application-platforms'
import { analyticsProvider, mustReconnect } from '../../../mobile/src/lib/full-report'
import { accountMetrics, metricsHelp, postMetrics } from '../../../mobile/src/lib/post-results'
import {
    providerEditors,
    providerRemoteCapabilities,
} from '../../../mobile/src/lib/provider-capabilities'
import phoneWords from '../../../mobile/src/lib/studio-messages/en.json'
import { performanceProviderForChannel } from '../lib/publication-performance'
import type { ProviderDefinition } from './contract'
import { providerMetaTable } from './meta'
import { installedProviders } from './registry'

// The phone cannot load Studio's definitions, which carry React components of the web. It keeps
// a copy of what each network can do with a published post: this is what keeps the copy true.

const definitions: readonly ProviderDefinition[] = installedProviders
const metaOf = (id: string) => providerMetaTable.find(meta => meta.id === id)
const nothing = {
    edit: false,
    pin: false,
    removal: false,
    unpublishes: false,
    needsCid: false,
    editOnce: null as number | null,
    window: null as number | null,
    note: null as string | null,
    mentions: false,
    emoji: false,
}

test('the phone offers on each network what Studio offers', () => {
    const studio = Object.fromEntries(
        definitions.map(definition => [
            definition.id,
            {
                edit: definition.supportsRemoteEdit === true,
                pin: definition.supportsRemotePin === true,
                removal: definition.supportsRemoteRemoval === true,
                unpublishes: definition.unpublishesOnRemoteRemoval === true,
                needsCid: definition.threadReceiptNeedsCid === true,
                editOnce: definition.remoteEditOnce?.withinMs ?? null,
                window: definition.remoteRemovalWindow?.durationMs ?? null,
                note: definition.remoteRemovalNote?.() ?? null,
                mentions: metaOf(definition.id)?.composerMentions === true,
                emoji: metaOf(definition.id)?.composerEmoji === true,
            },
        ])
    )
    const phone = Object.fromEntries(
        definitions.map(({ id }) => {
            const known = providerRemoteCapabilities[id]
            return [
                id,
                known === undefined
                    ? nothing
                    : {
                          edit: known.supportsRemoteEdit === true,
                          pin: known.supportsRemotePin === true,
                          removal: known.supportsRemoteRemoval === true,
                          unpublishes: known.unpublishesOnRemoteRemoval === true,
                          needsCid: known.threadReceiptNeedsCid === true,
                          editOnce: known.editOnceWithinMs ?? null,
                          window: known.removalWindowMs ?? null,
                          note:
                              known.removalNoteKey === undefined
                                  ? null
                                  : phoneWords[known.removalNoteKey],
                          mentions: known.composerMentions === true,
                          emoji: known.composerEmoji === true,
                      },
            ]
        })
    )
    expect(phone).toEqual(studio)
})

test('the phone formats the text of a network as Studio does', () => {
    const kinds = (of: (id: string) => string) =>
        Object.fromEntries(definitions.map(({ id }) => [id, of(id)]))
    expect(kinds(id => providerEditors[id] ?? 'plain')).toEqual(
        kinds(id => metaOf(id)?.editor ?? 'plain')
    )
})

test('the phone gives each network the name Studio gives it', () => {
    for (const [id, { name }] of Object.entries(providerRemoteCapabilities))
        expect(definitions.find(definition => definition.id === id)?.name).toBe(name)
})

test('the phone counts for a post what Studio counts, in the same words and order', () => {
    const studio = definitions.flatMap(({ id, analytics }) =>
        analytics === undefined
            ? []
            : [
                  {
                      id,
                      metrics: analytics.metrics.map(({ key, label }) => [key, label()]),
                      help: analytics.disabledHelp?.() ?? null,
                  },
              ]
    )
    const phone = studio.map(({ id }) => ({
        id,
        metrics: (postMetrics[id] ?? []).map(({ key, label }) => [key, phoneWords[label]]),
        help: metricsHelp[id] === undefined ? null : phoneWords[metricsHelp[id]],
    }))
    expect(phone).toEqual(studio)
    expect(Object.keys(postMetrics).sort()).toEqual(studio.map(({ id }) => id).sort())
})

test('the phone counts for an account what Studio counts', () => {
    const studio = Object.fromEntries(
        definitions.flatMap(({ id, analytics }) =>
            analytics?.accountMetrics === undefined
                ? []
                : [[id, analytics.accountMetrics.map(({ key, label }) => [key, label()])]]
        )
    )
    const phone = Object.fromEntries(
        Object.entries(accountMetrics).map(([id, metrics]) => [
            id,
            metrics.map(({ key, label }) => [key, phoneWords[label]]),
        ])
    )
    expect(phone).toEqual(studio)
})

test('the phone asks to reconnect where Studio does', () => {
    for (const { id, analytics } of definitions) {
        const connection = { state: 'active', scopes: [] as string[] }
        expect(mustReconnect(id, connection)).toBe(
            analytics?.requiresReconnectForInsights?.(connection as never) ?? false
        )
    }
    const agreed = { state: 'active', scopes: ['instagram_manage_insights', 'read_insights'] }
    for (const { id } of definitions) expect(mustReconnect(id, agreed)).toBe(false)
})

test('the phone reads the numbers of the same channels as Studio', () => {
    for (const { id } of definitions) {
        for (const channel of [
            { profileId: id, execution: { kind: 'built_in', contractId: id } },
            { profileId: id, execution: { kind: 'none' } },
            { profileId: 'my-own', execution: { kind: 'built_in', contractId: id } },
        ] as const)
            expect(analyticsProvider(channel)).toBe(performanceProviderForChannel(channel as never))
    }
})

test('the phone sets up the applications of the same networks as Studio', () => {
    const studio = definitions.flatMap(({ application, applicationProvider }) =>
        application === undefined || applicationProvider === undefined ? [] : [applicationProvider]
    )
    expect(Object.keys(applicationPlatforms).sort()).toEqual([...studio].sort())
    for (const { application, applicationProvider } of definitions) {
        if (application === undefined || applicationProvider === undefined) continue
        const phone = applicationPlatforms[applicationProvider as keyof typeof applicationPlatforms]
        expect(phone.options.length > 0).toBe(application.Options !== undefined)
    }
})
