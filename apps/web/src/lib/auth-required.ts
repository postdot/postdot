import { redirect } from '@tanstack/react-router'

import { ApiError } from './api-error'

/** Parses Studio paths without needing a live document. */
const STUDIO_ORIGIN = 'https://postdot.invalid'

/** Control characters would let a crafted value smuggle a second address. */
// oxlint-disable-next-line no-control-regex -- refusing crafted control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u

/**
 * The search parameters that carry a person's place in Studio across sign-in. Every other
 * parameter belongs to a view that rebuilds itself from these.
 */
const CONTINUATION_PARAMETERS = [
    'invitation',
    'organizationInvitation',
    'projectId',
    'workspaceId',
    'scope',
] as const

export interface StudioLocationParts {
    readonly pathname: string
    /** The router's validated search object, or a raw `?query` string. */
    readonly search: unknown
    /** Fragments come with or without their leading `#`, depending on the reader. */
    readonly hash?: string
}

/**
 * The answer no retry can fix: the request reached the server without a session it still
 * accepts. `Retry` belongs to transient failures, so this one asks for a sign-in instead
 * (GitHub #647).
 */
export function isAuthenticationRequiredError(error: unknown): boolean {
    if (!(error instanceof ApiError)) return false
    return (
        error.status === 401 ||
        error.code === 'unauthorized' ||
        error.code === 'unauthenticated' ||
        error.code === 'authentication_required'
    )
}

/** True for the authenticated Studio surface, the part a sign-in can return a person to. */
export function isStudioPath(pathname: string): boolean {
    return pathname === '/dashboard' || pathname.startsWith('/dashboard/')
}

/**
 * A post-sign-in destination the login route will honour: a same-origin absolute path
 * inside Studio. A protocol-relative (`//host`), backslash-prefixed or control-character
 * value is refused rather than trusted, so a crafted `continue` cannot leave the site.
 */
export function safeLoginContinuation(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined
    const candidate = value.trim()
    if (candidate.length === 0 || candidate.length > 2048) return undefined
    if (!candidate.startsWith('/') || candidate.startsWith('//')) return undefined
    if (candidate.includes('\\') || CONTROL_CHARACTERS.test(candidate)) return undefined

    let url: URL
    try {
        url = new URL(candidate, STUDIO_ORIGIN)
    } catch {
        return undefined
    }
    if (url.origin !== STUDIO_ORIGIN || !isStudioPath(url.pathname)) return undefined
    return `${url.pathname}${url.search}${url.hash}`
}

/**
 * The Studio page a person asked for, kept across sign-in: its path, the scope it was read
 * in and its fragment. Anything else is dropped instead of carried into the sign-in address.
 */
export function studioLoginContinuation({
    pathname,
    search,
    hash = '',
}: StudioLocationParts): string | undefined {
    if (!isStudioPath(pathname)) return undefined

    const params = new URLSearchParams()
    for (const key of CONTINUATION_PARAMETERS) {
        const value = readSearchString(search, key)
        if (value !== undefined) params.set(key, value)
    }

    const query = params.toString()
    const fragment = hash === '' || hash.startsWith('#') ? hash : `#${hash}`
    return safeLoginContinuation(`${pathname}${query === '' ? '' : `?${query}`}${fragment}`)
}

/** The open page as a sign-in continuation, when Studio can return a person there. */
export function currentStudioContinuation(
    location: StudioLocationParts | undefined = typeof window === 'undefined'
        ? undefined
        : window.location
): string | undefined {
    return location === undefined ? undefined : studioLoginContinuation(location)
}

/** The sign-in address, carrying the page the person asked for. */
export function loginPath(continuation: string | undefined): string {
    return continuation === undefined
        ? '/login'
        : `/login?${new URLSearchParams({ continue: continuation }).toString()}`
}

/** Leaves a page whose session ended for sign-in, keeping it out of the back history. */
export function goToLogin(continuation: string | undefined): void {
    if (typeof window === 'undefined') return
    window.location.replace(loginPath(continuation))
}

/**
 * The sign-in navigation a protected loader takes. A loader that fails its page instead
 * leaves the person on an error whose retry answer never changes.
 */
export function signInRedirect(location: StudioLocationParts) {
    return redirect({ href: loginPath(studioLoginContinuation(location)) })
}

/**
 * A protected read that resolves to `null` when the server answers 401, so a loader signs
 * in instead of failing the page with a retry that cannot help.
 */
export async function sessionRead<T>(read: Promise<T>): Promise<T | null> {
    try {
        return await read
    } catch (error) {
        if (isAuthenticationRequiredError(error)) return null
        throw error
    }
}

/** A search value as written, from a router search object or a raw query string. */
function readSearchString(search: unknown, key: string): string | undefined {
    if (typeof search === 'string') {
        const value = new URLSearchParams(search).get(key)
        return value === null || value.length === 0 ? undefined : value
    }
    if (typeof search !== 'object' || search === null) return undefined

    const value: unknown = Reflect.get(search, key)
    return typeof value === 'string' && value.length > 0 ? value : undefined
}
