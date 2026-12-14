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
}

type ProviderFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>
