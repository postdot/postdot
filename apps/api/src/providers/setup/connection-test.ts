import { readInstallationPublicUrl } from './public-url'
import type { ProviderSetupDeclaration } from './types'

/**
 * The step a setup test stops at, named so an operator knows what to correct
 * instead of reading a status code:
 * - `ready`: the check the platform allows answered.
 * - `not_configured`: nothing to test yet, no application is saved here.
 * - `callback_mismatch`: this installation cannot present a redirect the
 *   platform accepts, so the callback registered there cannot match.
 * - `unreachable`: no answer, or the platform answered that it is down.
 * - `wrong_client_id` / `wrong_secret`: the platform rejected the pair, and it
 *   either named the field or stayed silent, which points at the id first.
 * - `missing_scope`: the granted token does not carry every declared scope.
 * - `not_reviewed`: the platform refuses the call until it reviews the app.
 *
 * A test never publishes, never authorizes an account and never writes a
 * credential; it asks the platform one question about what is saved.
 */
export type ProviderSetupTestStep =
    | 'ready'
    | 'not_configured'
    | 'callback_mismatch'
    | 'unreachable'
    | 'wrong_client_id'
    | 'wrong_secret'
    | 'missing_scope'
    | 'not_reviewed'

export type ProviderSetupTestCheck = 'configuration' | 'credentials' | 'reachability'

export interface ProviderSetupTestResult {
    readonly providerId: string
    readonly step: ProviderSetupTestStep
    readonly checked: ProviderSetupTestCheck
    /** The platform's own words, capped and free of any credential. */
    readonly detail: string | null
}

export interface ProviderSetupProbeRequest {
    readonly method: 'GET' | 'POST'
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: string | null
}

export interface ProviderSetupProbeResponse {
    readonly status: number
    readonly body: string
}

export type ProviderSetupProbeFetch = (
    request: ProviderSetupProbeRequest
) => Promise<ProviderSetupProbeResponse>

export interface ProviderSetupApplicationCredentials {
    readonly clientId: string
    readonly clientSecret: string
}

export interface ProviderSetupTestInput {
    readonly declaration: ProviderSetupDeclaration
    readonly credentials: ProviderSetupApplicationCredentials | null
    /** The deployment's public address, before it is judged. */
    readonly publicUrl: string | null | undefined
    readonly fetch: ProviderSetupProbeFetch
}

const detailLimit = 200

// The platform's own words, in the order that decides the step: a refusal for
// review or for a scope is more specific than a credential rejection, and a
// rejection that names a field beats one that does not.
const notReviewedPattern =
    /not (?:been )?approved|in development|not enrolled|client-not-enrol|access_denied|access denied|needs? (?:app|business) (?:review|verification)|forbidden/i
const missingScopePattern = /scope|permission|insufficient/i
const secretPattern = /secret/i
const clientIdPattern =
    /client[ _-]?id|app[ _-]?id|api[ _-]?key|consumer[ _-]?key|unknown client|invalid client|unauthorized_client/i

function detailFrom(body: string): string | null {
    const text = body.replace(/\s+/g, ' ').trim()
    if (text === '') return null
    return text.length <= detailLimit ? text : `${text.slice(0, detailLimit - 1)}…`
}

/**
 * Turns what the platform answered into the step to correct. Ambiguity is
 * resolved toward the field a self-hoster mistypes first, and the platform's
 * message travels with the answer so nothing is lost.
 */
export function mapProbeRejection(body: string, status: number): ProviderSetupTestStep {
    const text = body
    if (notReviewedPattern.test(text)) return 'not_reviewed'
    if (missingScopePattern.test(text)) return 'missing_scope'
    if (secretPattern.test(text)) return 'wrong_secret'
    if (clientIdPattern.test(text)) return 'wrong_client_id'
    // A bare refusal with no words to read: a 403 is the platform closing the
    // door until review, anything else is the credential pair.
    return status === 403 ? 'not_reviewed' : 'wrong_client_id'
}

function grantedScopes(body: string): readonly string[] | null {
    try {
        const parsed: unknown = JSON.parse(body)
        if (typeof parsed !== 'object' || parsed === null) return null
        const scope = (parsed as { scope?: unknown }).scope
        if (typeof scope !== 'string') return null
        return scope.split(/[\s,]+/).filter(part => part !== '')
    } catch {
        return null
    }
}

function missingScopes(granted: readonly string[], declared: readonly string[]) {
    const grantedSet = new Set(granted)
    return declared.filter(scope => !grantedSet.has(scope))
}

/**
 * The one real check a platform allows, run against what this installation
 * saved. Every failure names its step, and no branch publishes anything.
 */
export async function testProviderSetup(
    input: ProviderSetupTestInput
): Promise<ProviderSetupTestResult> {
    const { declaration } = input
    const base = { providerId: declaration.providerId }

    if (declaration.credential === 'application' && input.credentials === null) {
        return { ...base, step: 'not_configured', checked: 'configuration', detail: null }
    }
    if (declaration.credential === 'application') {
        const publicUrl = readInstallationPublicUrl(input.publicUrl)
        if (publicUrl.value === null || publicUrl.problem !== null) {
            // The platform would send the operator back to an address this
            // installation cannot serve, so the registered redirect cannot match.
            // The detail is the address that was detected, never a status code.
            return {
                ...base,
                step: 'callback_mismatch',
                checked: 'configuration',
                detail: publicUrl.value,
            }
        }
    }

    const probe = declaration.probe
    const request = buildProbeRequest(probe, input.credentials)
    let response: ProviderSetupProbeResponse
    try {
        response = await input.fetch(request)
    } catch {
        return { ...base, step: 'unreachable', checked: probe.mode, detail: null }
    }

    if (probe.mode === 'reachability') {
        // The platform has no client-only grant for this scope set, so an
        // answer at all is the proof, and nothing here reads a credential.
        const reachable = response.status < 500 && response.status !== 429
        return reachable
            ? { ...base, step: 'ready', checked: 'reachability', detail: null }
            : {
                  ...base,
                  step: 'unreachable',
                  checked: 'reachability',
                  detail: detailFrom(response.body),
              }
    }

    if (response.status >= 500 || response.status === 429) {
        return {
            ...base,
            step: 'unreachable',
            checked: 'credentials',
            detail: detailFrom(response.body),
        }
    }
    if (response.status >= 400) {
        return {
            ...base,
            step: mapProbeRejection(response.body, response.status),
            checked: 'credentials',
            detail: detailFrom(response.body),
        }
    }

    const granted = grantedScopes(response.body)
    if (granted !== null) {
        const missing = missingScopes(granted, declaration.scopes)
        if (missing.length > 0) {
            return {
                ...base,
                step: 'missing_scope',
                checked: 'credentials',
                detail: missing.join(' '),
            }
        }
    }
    return { ...base, step: 'ready', checked: 'credentials', detail: null }
}

function buildProbeRequest(
    probe: ProviderSetupDeclaration['probe'],
    credentials: ProviderSetupApplicationCredentials | null
): ProviderSetupProbeRequest {
    const headers: Record<string, string> = { accept: 'application/json' }
    const form = new URLSearchParams()
    if (probe.grantType !== null) form.set('grant_type', probe.grantType)
    if (credentials !== null) {
        if (probe.credentials === 'basic') {
            headers.authorization = `Basic ${btoa(`${credentials.clientId}:${credentials.clientSecret}`)}`
        } else if (probe.credentials === 'body') {
            form.set('client_id', credentials.clientId)
            form.set('client_secret', credentials.clientSecret)
        }
    }
    const encoded = form.toString()
    if (probe.method === 'GET') {
        const url = encoded === '' ? probe.url : `${probe.url}?${encoded}`
        return { method: 'GET', url, headers, body: null }
    }
    headers['content-type'] = 'application/x-www-form-urlencoded'
    return { method: 'POST', url: probe.url, headers, body: encoded }
}
