// Kept apart from the passkey settings component so the sign-in page loads no settings UI.

import * as m from '@/paraglide/messages.js'

import { ApiError, formatApiError } from './api-error'

export function passkeysSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'
}

/**
 * Why a passkey ceremony failed, in terms the person can act on. The ceremony
 * library wraps the browser's own error as its cause and sometimes keeps the
 * cause's name, so the whole chain is read before a cause is decided: a refused
 * prompt must never reach the generic failure sentence ADR-103 rejects as a
 * final message.
 */
export type PasskeySignInFailure = 'cancelled' | 'unavailable' | 'not_registered' | 'failed'

interface PasskeyErrorChain {
    readonly messages: readonly string[]
    readonly names: ReadonlySet<string>
}

function passkeyErrorChain(error: unknown): PasskeyErrorChain {
    const messages: string[] = []
    const names = new Set<string>()
    let current: unknown = error
    for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
        messages.push(current.message)
        names.add(current.name)
        current = (current as { cause?: unknown }).cause
    }
    return { messages, names }
}

/**
 * The ceremony found no credential at all: the device has no fingerprint,
 * face, screen lock or security key the browser can use. Named so the person
 * is told to connect one instead of a generic failure. Only the absence
 * wording counts: a bare NotSupportedError also covers RP-ID and algorithm
 * mismatches, which keep the generic message for adding a passkey.
 */
export function isPasskeyUnavailable(error: unknown): boolean {
    return passkeyErrorChain(error).messages.some(message =>
        /no (available )?authenticator|authenticator (was )?not (found|available)|could not find (an )?authenticator/iu.test(
            message
        )
    )
}

/** The browser closed its passkey prompt: the person cancelled or it timed out. */
export function isPasskeyPromptDismissed(error: unknown): boolean {
    const { names } = passkeyErrorChain(error)
    return names.has('NotAllowedError') || names.has('AbortError')
}

/**
 * The refusal that signing in with a passkey met, so each cause gets its own
 * sentence and its own next step. A passkey the installation does not know is
 * an answer from the server; a browser that cannot run the ceremony at all is
 * a limit of the device.
 */
export function passkeySignInFailure(error: unknown): PasskeySignInFailure {
    if (error instanceof ApiError) {
        return error.status === 400 || error.status === 401 ? 'not_registered' : 'failed'
    }
    if (isPasskeyPromptDismissed(error)) return 'cancelled'
    if (isPasskeyUnavailable(error)) return 'unavailable'
    // The browser refused the ceremony itself: an unsupported authenticator, a
    // domain that no longer matches the passkey's relying party, or no WebAuthn.
    if (passkeyErrorChain(error).names.has('NotSupportedError')) return 'unavailable'
    return 'failed'
}

/**
 * What the sign-in page says after a passkey attempt failed. A refusal Postdot
 * answered keeps its own explanation, because the server knows more than the
 * browser told us; the browser's own refusals get a sentence about the prompt,
 * the device or the passkey, each ending in the next step. No cause falls back
 * to "this action did not finish" (ADR-103 §1).
 */
export function passkeySignInFailureMessage(error: unknown): string {
    switch (passkeySignInFailure(error)) {
        case 'cancelled':
            return m.passkeys_sign_in_cancelled_message()
        case 'unavailable':
            return m.passkeys_sign_in_unavailable_message()
        case 'not_registered':
            return m.passkeys_sign_in_not_registered_message()
        default:
            return error instanceof ApiError || error instanceof TypeError
                ? formatApiError(error)
                : m.passkeys_sign_in_failed_message()
    }
}
