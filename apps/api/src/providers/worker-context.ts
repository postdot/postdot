import type { NostrPublisherOptions } from '@postdot/nostr'

import type { PublisherRuntime } from '../modules/publishers/runtime'
export interface ProviderWorkerContext {
    readonly publisher: PublisherRuntime
    readonly fetcher: ProviderFetcher
    readonly discourseFetcher?: ProviderFetcher
    readonly lemmyFetcher?: ProviderFetcher
    readonly pinterestFetcher?: ProviderFetcher
    readonly micropubFetcher?: ProviderFetcher
    readonly mediumFetcher?: ProviderFetcher
    readonly threadsFetcher?: ProviderFetcher
    readonly pixelfedFetcher?: ProviderFetcher
    /** Relays are sockets: the installation's destination policy travels with them. */
    readonly nostrPublisherOptions?: NostrPublisherOptions
}

export type ProviderFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>
