import type { PublisherRuntime } from '../modules/publishers/runtime'
export interface ProviderWorkerContext {
    readonly publisher: PublisherRuntime
    readonly fetcher: ProviderFetcher
    readonly discourseFetcher?: ProviderFetcher
}

type ProviderFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>
