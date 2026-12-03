import type { RemoteEditContent, RemoteEditOutcome, RemoteEditRequest } from '@postdot/core'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import type { ProviderRemovalTarget } from './removal-contract'

export interface ProviderEditSource {
    readonly content: Readonly<Record<string, unknown>>
    readonly externalId: string
}

export type EditTarget = Omit<ProviderRemovalTarget, 'items'> & ProviderEditSource

export interface EditContext {
    readonly publisher: PublisherRuntime
    readonly signal: AbortSignal
    readonly now: number
    readonly stillEligible: () => Promise<boolean>
}

export interface EditDescription {
    readonly fields: readonly (keyof RemoteEditContent)[]
    readonly content: RemoteEditContent
    readonly maxTextLength?: number
    readonly notice?: 'poll_votes' | 'caption'
}

export type EditFailure = Extract<RemoteEditOutcome, { code: string }>

export interface ProviderEdit {
    readonly id: string
    readonly supportsRemoteEdit: true
    readonly describe: (source: ProviderEditSource) => EditDescription | { error: string }
    readonly prepareToken?: (
        target: EditTarget,
        context: EditContext
    ) => Promise<{
        accessToken: string
        fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    } | null>
    readonly prepareRequest: (
        target: EditTarget,
        token: string,
        content: RemoteEditContent
    ) => RemoteEditRequest | EditFailure
}

export function editFailure(code: string, message: string): EditFailure {
    return { state: 'failed', code, message }
}

export function describeText(
    source: ProviderEditSource,
    maxTextLength?: number,
    notice?: EditDescription['notice']
): EditDescription {
    return {
        fields: ['text'],
        content: { text: typeof source.content.text === 'string' ? source.content.text : '' },
        maxTextLength,
        notice,
    }
}
