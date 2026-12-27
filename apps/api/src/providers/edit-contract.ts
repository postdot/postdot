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
    readonly notice?: 'poll_votes' | 'caption' | 'one_edit'
}

export type EditFailure = Extract<RemoteEditOutcome, { code: string }>

export interface ProviderEdit {
    readonly id: string
    readonly supportsRemoteEdit: true
    /** A platform that accepts a single edit, for a while after publishing. */
    readonly once?: { readonly withinMs: number; readonly closed: string }
    readonly describe: (source: ProviderEditSource) => EditDescription | { error: string }
    readonly prepareToken?: (
        target: EditTarget,
        context: EditContext
    ) => Promise<{
        accessToken: string
        fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    } | null>
    /**
     * Reads the live post before the effect starts, for platforms whose edit replaces attributes
     * that the request omits. A read is not an effect, so it runs before the effect marker.
     */
    readonly readCurrent?: (
        target: EditTarget,
        token: string,
        fetcher: (input: string, init?: RequestInit) => Promise<Response>,
        context: {
            /** Speaks to the public network, without the account's credential. */
            readonly network: (input: string, init?: RequestInit) => Promise<Response>
            readonly now: () => number
        }
    ) => Promise<unknown>
    readonly prepareRequest: (
        target: EditTarget,
        token: string,
        content: RemoteEditContent,
        current: unknown,
        now: number
    ) => RemoteEditRequest | EditFailure
}

export function isEditFailure(value: unknown): value is EditFailure {
    return (
        typeof value === 'object' &&
        value !== null &&
        'state' in value &&
        (value.state === 'failed' || value.state === 'uncertain') &&
        'code' in value
    )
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
