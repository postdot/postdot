import type { ChannelProfileDefinition } from './channel-profile'
import { DomainInvariantError } from './invariants'
import type { ValidationIssue } from './validation'

/** Provider-neutral content keys of a native quote target on a channel version. */
export const QUOTE_URL_PATH = '/quoteUrl'
export const QUOTE_APPROVAL_POLICY_PATH = '/quoteApprovalPolicy'

export function withQuoteAuthoring(
    profile: ChannelProfileDefinition,
    revision: string,
    approvalPolicy = false
): ChannelProfileDefinition {
    if (profile.execution.kind !== 'built_in')
        throw new DomainInvariantError(
            'invalid_content',
            'Quotes require a native execution contract'
        )
    const schema = profile.contentSchema as {
        readonly properties: Readonly<Record<string, unknown>>
    }
    return {
        ...profile,
        version: profile.version + 1,
        profileHash: `${profile.profileHash}-quote`,
        schemaHash: `${profile.schemaHash}-quote`,
        contentSchema: {
            ...schema,
            properties: {
                ...schema.properties,
                quoteUrl: {
                    type: 'string',
                    title: 'Post to quote',
                    minLength: 1,
                    maxLength: 2048,
                },
                ...(approvalPolicy
                    ? {
                          quoteApprovalPolicy: {
                              type: 'string',
                              title: 'Who can quote this post',
                              maxLength: 16,
                              enum: ['public', 'followers', 'nobody'],
                          },
                      }
                    : {}),
            },
        },
        capabilities: {
            ...profile.capabilities,
            revision: `${profile.capabilities.revision}-quote`,
        },
        execution: { ...profile.execution, revision },
    }
}

/** An authoring issue on the quote target, shown beside the field before scheduling. */
export function quoteValidationIssue(code: string, message: string): ValidationIssue {
    return { path: QUOTE_URL_PATH, code, message, severity: 'error', source: 'capability' }
}

/** Runs a provider URL parser and reports its refusal as an authoring issue. */
export function quoteUrlIssues(
    content: Readonly<Record<string, unknown>>,
    parse: (value: unknown) => unknown
): ValidationIssue[] {
    if (content.quoteUrl === undefined) return []
    try {
        parse(content.quoteUrl)
        return []
    } catch (error) {
        if (!(error instanceof QuoteTargetError)) throw error
        return [quoteValidationIssue('quote.url_invalid', error.message)]
    }
}

export function parseQuoteUrl(value: unknown): URL | null {
    if (typeof value !== 'string' || value.length > 2048) return null
    const url = URL.parse(value)
    return url?.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null
}

export type QuoteApprovalPolicy = 'public' | 'followers' | 'nobody'

export function readQuoteApprovalPolicy(value: unknown): QuoteApprovalPolicy | undefined {
    return value === 'public' || value === 'followers' || value === 'nobody' ? value : undefined
}

/** A quote target that cannot be used, with a message safe to show to the author. */
export class QuoteTargetError extends Error {
    override readonly name: string = 'QuoteTargetError'
}

export type QuoteFetcher = (input: URL, init?: RequestInit) => Promise<Response>

export interface QuoteFetchOptions {
    readonly accessToken?: string
    readonly headers?: Readonly<Record<string, string>>
    /** Statuses that mean "no such record" and resolve to `null` instead of an error. */
    readonly absentStatuses?: readonly number[]
}

/** Reads a platform JSON response while checking a quote target, with bounded failures. */
export async function fetchQuoteData(
    url: URL,
    fetcher: QuoteFetcher,
    options: QuoteFetchOptions = {}
): Promise<unknown> {
    let response: Response
    try {
        response = await fetcher(url, {
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
            headers: {
                accept: 'application/json',
                ...options.headers,
                ...(options.accessToken ? { authorization: `Bearer ${options.accessToken}` } : {}),
            },
        })
    } catch {
        throw new QuoteTargetError('The quoted post could not be checked. Try again.')
    }
    if (options.absentStatuses?.includes(response.status)) return null
    if (response.status === 404 || response.status === 410)
        throw new QuoteTargetError('The quoted post could not be found')
    if (response.status === 401 || response.status === 403)
        throw new QuoteTargetForbiddenError('The connected account cannot read the quoted post')
    if (!response.ok) throw new QuoteTargetError('The quoted post could not be checked. Try again.')
    try {
        return await response.json()
    } catch {
        throw new QuoteTargetError('The platform returned an invalid response for the quoted post')
    }
}

/** The platform refused to let the connected account read the quoted post. */
export class QuoteTargetForbiddenError extends QuoteTargetError {}
