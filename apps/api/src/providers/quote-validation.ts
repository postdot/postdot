import { DomainInvariantError, QuoteTargetError } from '@postdot/core'

import type { ManualStore } from '../modules/projects/types'
import type { PublisherRuntime } from '../modules/publishers/runtime'
import { serverProviders } from './registry'

/** How long a server's quote support answer is reused by editor reads. */
const AVAILABILITY_TTL_MS = 10 * 60_000

export function createQuoteValidation(
    manual: ManualStore,
    publisher?: PublisherRuntime,
    now: () => number = Date.now
) {
    // Editor reads repeat often; a server's version changes rarely. Scheduling never uses this.
    const supported = new Map<string, { readonly value: boolean; readonly expiresAt: number }>()
    async function checkContent(
        projectId: string,
        channelId: string,
        subjectId: string,
        content: Readonly<Record<string, unknown>> | undefined
    ) {
        if (content?.quoteUrl === undefined) return
        const profile = await manual.getChannelProfileState(projectId, channelId, subjectId)
        if (profile?.active.profile.execution.kind !== 'built_in') return
        try {
            const connection = await publisher?.publisherStore.getPublisherConnection(
                projectId,
                channelId,
                subjectId
            )
            if (!connection || connection.state !== 'active')
                throw new QuoteTargetError('Connect the channel account before scheduling a quote')
            const provider = serverProviders.find(item => item.id === connection.providerId)
            if (!provider || !('quote' in provider))
                throw new QuoteTargetError('This channel does not support native quotes')
            provider.quote.check(content, Array.isArray(content.media) && content.media.length > 0)

            const secrets = await publisher?.credentialStore.resolvePublisherCredentialSecrets(
                projectId,
                connection.credentialId
            )
            if (!secrets)
                throw new QuoteTargetError(
                    'Reconnect the channel account before scheduling a quote'
                )
            await provider.quote.resolve(content.quoteUrl, {
                accessToken: secrets.accessToken,
                endpointUrl: connection.endpointUrl,
                externalAccountId: connection.externalAccountId,
                fetcher: publisher?.quoteNetworkFetcher,
            })
        } catch (error) {
            if (!(error instanceof QuoteTargetError)) throw error
            throw new DomainInvariantError('invalid_content', error.message)
        }
    }

    async function checkDraft(
        projectId: string,
        publicationId: string,
        subjectId: string,
        expectedRevision: number,
        selected = false
    ) {
        const editor = await manual.getPublicationEditorState(projectId, publicationId, subjectId)
        if (!editor || editor.draft.revision !== expectedRevision) return
        await checkContent(
            projectId,
            editor.channel.id,
            subjectId,
            selected ? editor.selectedTarget?.content : editor.draft.content
        )
    }

    async function availability(
        projectId: string,
        channelId: string,
        subjectId: string,
        execution: {
            readonly kind: string
            readonly contractId?: string
            readonly revision?: string
        }
    ): Promise<'server_unsupported' | undefined> {
        if (execution.kind !== 'built_in') return
        const provider = serverProviders.find(item => item.id === execution.contractId)
        if (
            !provider ||
            !('quote' in provider) ||
            !('available' in provider.quote) ||
            provider.profile.execution.kind !== 'built_in' ||
            provider.profile.execution.revision !== execution.revision
        )
            return
        const connection = await publisher?.publisherStore.getPublisherConnection(
            projectId,
            channelId,
            subjectId
        )
        if (!connection || connection.state !== 'active') return
        const key = `${provider.id} ${connection.endpointUrl ?? ''}`
        const cached = supported.get(key)
        if (cached && cached.expiresAt > now())
            return cached.value ? undefined : 'server_unsupported'
        try {
            const value = await provider.quote.available({
                accessToken: '',
                endpointUrl: connection.endpointUrl,
                fetcher: publisher?.quoteNetworkFetcher,
            })
            supported.set(key, { value, expiresAt: now() + AVAILABILITY_TTL_MS })
            return value ? undefined : 'server_unsupported'
        } catch (error) {
            // An unreachable server is not proof that quotes are off; scheduling checks again.
            if (!(error instanceof QuoteTargetError)) throw error
            return
        }
    }

    return { checkContent, checkDraft, availability }
}
