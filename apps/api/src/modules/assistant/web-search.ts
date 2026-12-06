import { isIP } from 'node:net'

import {
    createNetworkControlledBinaryFetcher,
    type CustomHttpRequester,
    type NetworkControlledBinaryFetcher,
    type PrivateDestinationRule,
    type ResolveHostname,
} from '@postdot/custom-http'
import type { createInstallationWebSearchSettingsStore } from '@postdot/db'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

/**
 * Assistant web search (SPEC-019). An administrator picks one search service for the
 * installation; the Assistant's `web_search` tool sends it public query terms only. Each service
 * is a small adapter that returns the same short result list. The Labs switch
 * `assistant-web-search` turns the feature on; these settings choose the service, hold its key
 * and set daily budgets. Queries are never logged.
 */

export const webSearchProviderSchema = Type.Union([
    Type.Literal('tinyfish'),
    Type.Literal('searxng'),
])
export type WebSearchProvider = Static<typeof webSearchProviderSchema>

/** Daily budgets, counted per UTC day for the whole installation. */
export const webSearchBudgetLimits = { minimum: 1, maximum: 10_000 } as const
export const defaultWebSearchBudgets = { searchesPerDay: 100, pageReadsPerDay: 300 } as const
const budget = (description: string) => Type.Integer({ ...webSearchBudgetLimits, description })
const budgetFields = {
    searchesPerDay: budget('Searches the assistant may send per UTC day.'),
    pageReadsPerDay: budget('Pages the assistant may read per UTC day.'),
}

const sharedFields = {
    provider: webSearchProviderSchema,
    /** The SearXNG address, such as http://searxng:8080; used only with `searxng`. */
    searxngUrl: Type.String({ maxLength: 2048 }),
}

export const webSearchSettingsInputSchema = Type.Object({
    ...sharedFields,
    /** The TinyFish key. Omitted keeps the stored key, `null` removes it. */
    apiKey: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()])
    ),
    /** Omitted keeps the current budget. */
    searchesPerDay: Type.Optional(budgetFields.searchesPerDay),
    pageReadsPerDay: Type.Optional(budgetFields.pageReadsPerDay),
})
export const webSearchSettingsSchema = Type.Object({
    ...sharedFields,
    ...budgetFields,
    hasApiKey: Type.Boolean(),
    /** True when the service has what it needs: a TinyFish key or a SearXNG address. */
    ready: Type.Boolean(),
    source: Type.Union([
        Type.Literal('database'),
        Type.Literal('deployment'),
        Type.Literal('none'),
    ]),
})
export type WebSearchSettingsInput = Static<typeof webSearchSettingsInputSchema>
export type WebSearchSettingsView = Static<typeof webSearchSettingsSchema>

const storedSchema = Type.Object({
    ...sharedFields,
    apiKey: Type.Optional(Type.String({ minLength: 1 })),
    searchesPerDay: Type.Optional(budgetFields.searchesPerDay),
    pageReadsPerDay: Type.Optional(budgetFields.pageReadsPerDay),
})
type StoredWebSearchSettings = Static<typeof storedSchema>

export type WebSearchConfig =
    | { readonly provider: 'tinyfish'; readonly apiKey: string }
    | { readonly provider: 'searxng'; readonly searxngUrl: string }

export interface WebSearchBudgets {
    readonly searchesPerDay: number
    readonly pageReadsPerDay: number
}

export interface WebSearchInitialSettings {
    readonly provider: WebSearchProvider
    readonly searxngUrl?: string
    readonly apiKey?: string
}

export class WebSearchSettingsError extends Error {
    constructor(
        readonly reason: 'missing_api_key' | 'invalid_searxng_url',
        message: string
    ) {
        super(message)
        this.name = 'WebSearchSettingsError'
    }
}

const metadataHosts = new Set([
    '169.254.169.254',
    '169.254.170.2',
    '100.100.100.200',
    'fd00:ec2::254',
    'fd00:ec2::253',
    'metadata.google.internal',
    'metadata.goog',
])

/** Checks the SearXNG address and returns it without a trailing slash. */
export function normalizeSearxngUrl(value: string): string {
    const invalid = (message: string) => new WebSearchSettingsError('invalid_searxng_url', message)
    let parsed: URL
    try {
        parsed = new URL(value.trim())
    } catch {
        throw invalid('The SearXNG address must be absolute, such as http://searxng:8080')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
        throw invalid('The SearXNG address must use http or https')
    if (parsed.username !== '' || parsed.password !== '')
        throw invalid('The SearXNG address must not contain credentials')
    if (parsed.search !== '' || parsed.hash !== '')
        throw invalid('The SearXNG address must not contain a query string or fragment')
    if (metadataHosts.has(parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()))
        throw invalid('The SearXNG address cannot target an infrastructure metadata endpoint')
    return parsed.href.replace(/\/+$/, '')
}

/** Settings may be saved before they are complete; the tools need a complete service. */
function validateComplete(settings: StoredWebSearchSettings): void {
    if (settings.provider === 'tinyfish' && settings.apiKey === undefined)
        throw new WebSearchSettingsError('missing_api_key', 'TinyFish needs an API key')
    if (settings.provider === 'searxng') normalizeSearxngUrl(settings.searxngUrl)
}

export async function createWebSearchSettingsService(options: {
    readonly store: ReturnType<typeof createInstallationWebSearchSettingsStore>
    readonly initial?: WebSearchInitialSettings
    readonly onChange?: () => void
}) {
    const read = async (): Promise<StoredWebSearchSettings | null> => {
        const persisted = await options.store.read()
        if (persisted === null) return null
        const decoded: unknown = JSON.parse(persisted)
        if (!Value.Check(storedSchema, decoded))
            throw new Error('Stored web search configuration is invalid')
        return decoded
    }
    let stored = await read()
    const initial = (): StoredWebSearchSettings | undefined =>
        options.initial === undefined
            ? undefined
            : {
                  provider: options.initial.provider,
                  searxngUrl: options.initial.searxngUrl ?? '',
                  ...(options.initial.apiKey === undefined
                      ? {}
                      : { apiKey: options.initial.apiKey }),
              }
    const configured = () => stored ?? initial()

    const budgets = (settings = configured()): WebSearchBudgets => ({
        searchesPerDay: settings?.searchesPerDay ?? defaultWebSearchBudgets.searchesPerDay,
        pageReadsPerDay: settings?.pageReadsPerDay ?? defaultWebSearchBudgets.pageReadsPerDay,
    })

    const view = (): WebSearchSettingsView => {
        const settings = configured()
        return {
            provider: settings?.provider ?? 'tinyfish',
            searxngUrl: settings?.searxngUrl ?? '',
            ...budgets(settings),
            hasApiKey: settings?.apiKey !== undefined,
            ready: settings !== undefined && complete(settings),
            source: stored !== null ? 'database' : options.initial ? 'deployment' : 'none',
        }
    }

    const resolve = (input: WebSearchSettingsInput): StoredWebSearchSettings => {
        const previous = configured()
        // The key only ever goes to TinyFish, so switching services keeps it.
        const apiKey = input.apiKey === undefined ? previous?.apiKey : (input.apiKey ?? undefined)
        const searxngUrl = input.searxngUrl.trim()
        const current = budgets(previous)
        const next: StoredWebSearchSettings = {
            provider: input.provider,
            searxngUrl:
                input.provider === 'searxng' && searxngUrl !== ''
                    ? normalizeSearxngUrl(searxngUrl)
                    : searxngUrl,
            ...(apiKey === undefined ? {} : { apiKey }),
            searchesPerDay: input.searchesPerDay ?? current.searchesPerDay,
            pageReadsPerDay: input.pageReadsPerDay ?? current.pageReadsPerDay,
        }
        return next
    }

    const complete = (settings: StoredWebSearchSettings) => {
        try {
            validateComplete(settings)
            return true
        } catch {
            return false
        }
    }

    const toConfig = (settings: StoredWebSearchSettings): WebSearchConfig =>
        settings.provider === 'tinyfish'
            ? { provider: 'tinyfish', apiKey: settings.apiKey ?? '' }
            : { provider: 'searxng', searxngUrl: normalizeSearxngUrl(settings.searxngUrl) }

    let tail: Promise<unknown> = Promise.resolve()
    return {
        view,
        /**
         * The search service the Assistant uses, or nothing until one is configured. The Labs
         * switch is checked by the caller.
         */
        current(): WebSearchConfig | undefined {
            const settings = configured()
            if (settings === undefined) return undefined
            try {
                validateComplete(settings)
                return toConfig(settings)
            } catch {
                return undefined
            }
        },
        /** Today's limits for searches and page reads. */
        budgets(): WebSearchBudgets {
            return budgets()
        },
        candidate(input: WebSearchSettingsInput): WebSearchConfig {
            const settings = resolve(input)
            validateComplete(settings)
            return toConfig(settings)
        },
        async reload() {
            stored = await read()
        },
        async save(input: WebSearchSettingsInput): Promise<WebSearchSettingsView> {
            const operation = tail.then(async () => {
                const next = resolve(input)
                await options.store.write(JSON.stringify(next))
                stored = next
                options.onChange?.()
            })
            tail = operation.catch(() => {})
            await operation
            return view()
        },
    }
}
export type WebSearchSettingsService = Awaited<ReturnType<typeof createWebSearchSettingsService>>

/** What the model may ask for: public query terms and a few filters, nothing else. */
export interface WebSearchQuery {
    readonly query: string
    readonly recency?: 'day' | 'week' | 'month' | 'year'
    readonly news?: boolean
    /** A two-letter language code such as `en` or `fr`. */
    readonly language?: string
}

export interface WebSearchResult {
    readonly title: string
    readonly url: string
    readonly snippet: string
    /** As the service reports it, when it does. */
    readonly date?: string
    /** The site or publisher name, or the host. */
    readonly source: string
}

export type WebSearchErrorCode =
    | 'unauthorized'
    | 'payment_required'
    | 'rate_limited'
    | 'invalid_query'
    | 'unavailable'
    | 'invalid_response'

export class WebSearchError extends Error {
    constructor(
        readonly code: WebSearchErrorCode,
        message: string,
        /** Seconds until the service accepts searches again, when it said so. */
        readonly retryAfterSeconds?: number
    ) {
        super(message)
        this.name = 'WebSearchError'
    }
}

export const webSearchLimits = {
    maxQueryLength: 300,
    maxResults: 8,
    maxSnippetLength: 400,
    maxTitleLength: 200,
    maxResponseBytes: 512 * 1024,
    timeoutMs: 15_000,
    concurrency: 4,
    defaultCooldownSeconds: 60,
    maxCooldownSeconds: 3600,
} as const

const recencyMinutes = { day: 1440, week: 10_080, month: 43_200, year: 525_600 } as const
const tinyFishUrl = 'https://api.search.tinyfish.ai'
const userAgent = 'Postdot-Assistant (+https://postdot.app/docs)'

export interface WebNetworkOptions {
    /** Replaces DNS in tests. */
    readonly resolveHostname?: ResolveHostname
    /** Replaces the socket layer in tests. */
    readonly requester?: CustomHttpRequester
}

interface WebSearchAdapter {
    search(query: WebSearchQuery, signal: AbortSignal): Promise<readonly WebSearchResult[]>
}

/** The SearXNG address may be private: only that host and port, nothing else, is allowed. */
function searxngDestination(searxngUrl: string): PrivateDestinationRule {
    const url = new URL(searxngUrl)
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    const scheme = url.protocol === 'https:' ? 'https' : 'http'
    const port = url.port === '' ? (scheme === 'https' ? 443 : 80) : Number(url.port)
    const family = isIP(hostname)
    return family === 0
        ? { kind: 'hostname', hostname, port, schemes: [scheme] }
        : { kind: 'cidr', cidr: `${hostname}/${family === 4 ? 32 : 128}`, port, schemes: [scheme] }
}

function retryAfter(value: string | undefined, now: number): number | undefined {
    if (value === undefined) return undefined
    const seconds = Number(value)
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds)
    const date = Date.parse(value)
    return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000))
}

function parseJson(bytes: Uint8Array): unknown {
    try {
        return JSON.parse(new TextDecoder().decode(bytes))
    } catch {
        return null
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function text(value: unknown, max: number): string {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function publicUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null
    try {
        const url = new URL(value)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        if (url.username !== '' || url.password !== '') return null
        return url.href
    } catch {
        return null
    }
}

function result(
    entry: Record<string, unknown>,
    fields: { title: string; snippet: string; date: string; source: string }
): WebSearchResult | null {
    const url = publicUrl(entry.url)
    if (url === null) return null
    const date = text(entry[fields.date], 40)
    const source = text(entry[fields.source], 100) || new URL(url).hostname
    return {
        title: text(entry[fields.title], webSearchLimits.maxTitleLength) || url,
        url,
        snippet: text(entry[fields.snippet], webSearchLimits.maxSnippetLength),
        ...(date === '' ? {} : { date }),
        source,
    }
}

function failure(status: number, body: unknown, retryAfterSeconds: number | undefined) {
    const code =
        isRecord(body) && isRecord(body.error) && typeof body.error.code === 'string'
            ? body.error.code
            : ''
    if (status === 401 || status === 403)
        return new WebSearchError(
            'unauthorized',
            'The search service refused the API key. An administrator can check it in Settings.'
        )
    if (status === 402)
        return new WebSearchError(
            'payment_required',
            code === 'FREE_ALLOWANCE_EXHAUSTED'
                ? 'The free daily search allowance is used up. It resets at midnight UTC.'
                : 'The search account has no credits left. An administrator can add funds.'
        )
    if (status === 429)
        return new WebSearchError(
            'rate_limited',
            retryAfterSeconds === undefined
                ? 'The search service limit is reached. Try again later.'
                : `The search service limit is reached. Try again in ${retryAfterSeconds} seconds.`,
            retryAfterSeconds
        )
    if (status === 400)
        return new WebSearchError('invalid_query', 'The search service rejected this query.')
    return new WebSearchError('unavailable', `The search service answered ${status}.`)
}

function tinyFishAdapter(
    apiKey: string,
    fetcher: NetworkControlledBinaryFetcher,
    now: () => number
): WebSearchAdapter {
    return {
        async search(query, signal) {
            const url = new URL(tinyFishUrl)
            url.searchParams.set('query', query.query)
            if (query.language !== undefined) url.searchParams.set('language', query.language)
            if (query.news) url.searchParams.set('domain_type', 'news')
            if (query.recency !== undefined)
                url.searchParams.set('recency_minutes', String(recencyMinutes[query.recency]))
            const response = await fetcher(url, {
                method: 'GET',
                headers: {
                    'x-api-key': apiKey,
                    accept: 'application/json',
                    'user-agent': userAgent,
                },
                signal,
            })
            const body = parseJson(response.body)
            // Redirects are never followed, so one is a failure too.
            if (response.status >= 300)
                throw failure(
                    response.status,
                    body,
                    retryAfter(response.headers['retry-after'], now())
                )
            if (response.bodyTruncated || !isRecord(body) || !Array.isArray(body.results))
                throw new WebSearchError('invalid_response', 'The search service answered oddly.')
            return body.results
                .filter(isRecord)
                .map(entry =>
                    result(entry, {
                        title: 'title',
                        snippet: 'snippet',
                        date: 'date',
                        source: 'site_name',
                    })
                )
                .filter(entry => entry !== null)
        },
    }
}

function searxngAdapter(
    searxngUrl: string,
    fetcher: NetworkControlledBinaryFetcher,
    now: () => number
): WebSearchAdapter {
    return {
        async search(query, signal) {
            const url = new URL(`${searxngUrl}/search`)
            url.searchParams.set('q', query.query)
            url.searchParams.set('format', 'json')
            if (query.language !== undefined) url.searchParams.set('language', query.language)
            if (query.news) url.searchParams.set('categories', 'news')
            if (query.recency !== undefined) url.searchParams.set('time_range', query.recency)
            const response = await fetcher(url, {
                method: 'GET',
                headers: { accept: 'application/json', 'user-agent': userAgent },
                signal,
            })
            const body = parseJson(response.body)
            if (response.status === 403)
                throw new WebSearchError(
                    'unauthorized',
                    'SearXNG refused the request. Its JSON format may be off: add json to search.formats in its settings.'
                )
            // Redirects are never followed, so one is a failure too.
            if (response.status >= 300)
                throw failure(
                    response.status,
                    body,
                    retryAfter(response.headers['retry-after'], now())
                )
            if (response.bodyTruncated || !isRecord(body) || !Array.isArray(body.results))
                throw new WebSearchError('invalid_response', 'SearXNG answered oddly.')
            return body.results
                .filter(isRecord)
                .map(entry =>
                    result(entry, {
                        title: 'title',
                        snippet: 'content',
                        date: 'publishedDate',
                        source: 'engine',
                    })
                )
                .filter(entry => entry !== null)
        },
    }
}

/** Two-letter language codes only, so a query cannot smuggle text through this field. */
const languagePattern = /^[a-z]{2}$/

export function normalizeWebSearchQuery(input: WebSearchQuery): WebSearchQuery {
    const query = input.query.replace(/\s+/g, ' ').trim()
    if (query === '') throw new WebSearchError('invalid_query', 'The query is empty.')
    if (query.length > webSearchLimits.maxQueryLength)
        throw new WebSearchError(
            'invalid_query',
            `Keep the query under ${webSearchLimits.maxQueryLength} characters: public search terms only.`
        )
    const language = input.language?.trim().toLowerCase()
    if (language !== undefined && language !== '' && !languagePattern.test(language))
        throw new WebSearchError('invalid_query', 'Use a two-letter language code such as en.')
    return {
        query,
        ...(input.recency === undefined ? {} : { recency: input.recency }),
        ...(input.news === true ? { news: true } : {}),
        ...(language === undefined || language === '' ? {} : { language }),
    }
}

/**
 * Runs searches against the configured service. Honors `Retry-After`: after a 429, searches are
 * refused locally until the service accepts them again, without calling it.
 */
export function createWebSearcher(
    options: {
        readonly network?: WebNetworkOptions
        readonly now?: () => number
        readonly timeoutMs?: number
    } = {}
) {
    const now = options.now ?? Date.now
    let coolingUntil = 0
    let running = 0

    const fetcherFor = (config: WebSearchConfig) =>
        createNetworkControlledBinaryFetcher({
            ...(options.network?.resolveHostname === undefined
                ? {}
                : { resolveHostname: options.network.resolveHostname }),
            ...(options.network?.requester === undefined
                ? {}
                : { requester: options.network.requester }),
            maxResponseBytes: webSearchLimits.maxResponseBytes,
            privateDestinations:
                config.provider === 'searxng' ? [searxngDestination(config.searxngUrl)] : [],
        })

    return {
        async search(
            config: WebSearchConfig,
            input: WebSearchQuery,
            signal?: AbortSignal
        ): Promise<readonly WebSearchResult[]> {
            const query = normalizeWebSearchQuery(input)
            const waitSeconds = Math.ceil((coolingUntil - now()) / 1000)
            if (waitSeconds > 0)
                throw new WebSearchError(
                    'rate_limited',
                    `The search service limit is reached. Try again in ${waitSeconds} seconds.`,
                    waitSeconds
                )
            if (running >= webSearchLimits.concurrency)
                throw new WebSearchError(
                    'unavailable',
                    'Too many searches are running. Try again in a moment.'
                )
            running += 1
            const fetcher = fetcherFor(config)
            const adapter =
                config.provider === 'tinyfish'
                    ? tinyFishAdapter(config.apiKey, fetcher, now)
                    : searxngAdapter(config.searxngUrl, fetcher, now)
            const timeout = AbortSignal.timeout(options.timeoutMs ?? webSearchLimits.timeoutMs)
            try {
                const results = await adapter.search(
                    query,
                    signal === undefined ? timeout : AbortSignal.any([signal, timeout])
                )
                return dedupe(results).slice(0, webSearchLimits.maxResults)
            } catch (error) {
                if (error instanceof WebSearchError) {
                    if (error.code === 'rate_limited')
                        coolingUntil =
                            now() +
                            Math.min(
                                error.retryAfterSeconds ?? webSearchLimits.defaultCooldownSeconds,
                                webSearchLimits.maxCooldownSeconds
                            ) *
                                1000
                    throw error
                }
                // Transport errors can echo the address; keep the message generic.
                if (error instanceof Error && error.name === 'TimeoutError')
                    throw new WebSearchError(
                        'unavailable',
                        'The search service did not answer in time.'
                    )
                throw new WebSearchError(
                    'unavailable',
                    config.provider === 'searxng'
                        ? 'SearXNG could not be reached at the configured address.'
                        : 'The search service could not be reached.'
                )
            } finally {
                running -= 1
            }
        },
    }
}
export type WebSearcher = ReturnType<typeof createWebSearcher>

function dedupe(results: readonly WebSearchResult[]): WebSearchResult[] {
    const seen = new Set<string>()
    return results.filter(entry => {
        if (seen.has(entry.url)) return false
        seen.add(entry.url)
        return true
    })
}

export type WebSearchTestResult =
    | { readonly ok: true; readonly latencyMs: number; readonly results: number }
    | { readonly ok: false; readonly code: WebSearchErrorCode; readonly message: string }

/** Sends one fixed public query, so an administrator can check the service without saving. */
export async function testWebSearch(
    searcher: WebSearcher,
    config: WebSearchConfig
): Promise<WebSearchTestResult> {
    const started = performance.now()
    try {
        const results = await searcher.search(config, {
            query: 'open source social media scheduler',
        })
        return {
            ok: true,
            latencyMs: Math.round(performance.now() - started),
            results: results.length,
        }
    } catch (error) {
        return error instanceof WebSearchError
            ? { ok: false, code: error.code, message: error.message }
            : { ok: false, code: 'unavailable', message: 'The search service did not answer.' }
    }
}
