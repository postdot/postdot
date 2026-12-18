import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { ApiError } from './api-transport'
import { isPasskeyUnavailable, passkeySignInFailure, passkeySignInFailureMessage } from './passkeys'

function namedError(name: string, message: string) {
    const error = new Error(message)
    error.name = name
    return error
}

/** The ceremony library wraps the browser's error as the cause of its own. */
function ceremonyError(cause: Error) {
    const wrapped = new Error('WebAuthn ceremony failed', { cause })
    wrapped.name = 'WebAuthnError'
    return wrapped
}

test('the browser "no available authenticator" refusal counts', () => {
    const error = new Error('No available authenticator')
    error.name = 'NotSupportedError'
    expect(isPasskeyUnavailable(error)).toBe(true)
})

test('the ceremony wrapper is unwrapped to its cause', () => {
    const cause = new Error('no authenticator')
    cause.name = 'NotSupportedError'
    const wrapped = new Error('WebAuthn ceremony failed', { cause })
    expect(isPasskeyUnavailable(wrapped)).toBe(true)
})

test('RP-ID and algorithm refusals stay generic, not "no authenticator"', () => {
    const rpError = new Error('The rpId is not supported')
    rpError.name = 'NotSupportedError'
    expect(isPasskeyUnavailable(rpError)).toBe(false)
    const algError = new Error("The algorithm 'RS256' is not supported")
    algError.name = 'NotSupportedError'
    expect(isPasskeyUnavailable(algError)).toBe(false)
})

test('a cancelled prompt and unrelated failures are not "no authenticator"', () => {
    const cancelled = new Error('The user cancelled')
    cancelled.name = 'NotAllowedError'
    expect(isPasskeyUnavailable(cancelled)).toBe(false)
    expect(isPasskeyUnavailable(new Error('Network request failed'))).toBe(false)
    expect(isPasskeyUnavailable('no authenticator')).toBe(false)
    expect(isPasskeyUnavailable(null)).toBe(false)
})

test('a closed prompt is its own cause, also when the ceremony wrapped it', () => {
    expect(passkeySignInFailure(namedError('NotAllowedError', 'The operation was cancelled'))).toBe(
        'cancelled'
    )
    expect(passkeySignInFailure(namedError('AbortError', 'The operation was aborted'))).toBe(
        'cancelled'
    )
    expect(passkeySignInFailure(ceremonyError(namedError('NotAllowedError', 'timed out')))).toBe(
        'cancelled'
    )
})

test('a device without an authenticator is told so, not given a generic failure', () => {
    expect(
        passkeySignInFailure(
            ceremonyError(namedError('NotSupportedError', 'No available authenticator'))
        )
    ).toBe('unavailable')
    // A browser that cannot run the ceremony at all is a limit of the device.
    expect(
        passkeySignInFailure(namedError('NotSupportedError', 'Public-key credentials unsupported'))
    ).toBe('unavailable')
})

test('a passkey this installation does not know is the server answer', () => {
    expect(passkeySignInFailure(new ApiError(401, 'unauthorized', 'Not authenticated'))).toBe(
        'not_registered'
    )
    expect(passkeySignInFailure(new ApiError(400, 'invalid_input', 'Unable to verify'))).toBe(
        'not_registered'
    )
    // An outage is not a statement about the passkey.
    expect(passkeySignInFailure(new ApiError(503, 'unavailable', 'Not now'))).toBe('failed')
})

test('anything else stays a passkey failure rather than a generic one', () => {
    expect(passkeySignInFailure(namedError('UnknownError', 'The authenticator failed'))).toBe(
        'failed'
    )
    expect(passkeySignInFailure(new TypeError('Failed to fetch'))).toBe('failed')
    expect(passkeySignInFailure('something odd')).toBe('failed')
})

test('each cause says what happened and what to do next', () => {
    expect(
        passkeySignInFailureMessage(ceremonyError(namedError('NotAllowedError', 'cancelled')))
    ).toBe(m.passkeys_sign_in_cancelled_message())
    expect(
        passkeySignInFailureMessage(
            ceremonyError(namedError('NotSupportedError', 'No available authenticator'))
        )
    ).toBe(m.passkeys_sign_in_unavailable_message())
    expect(
        passkeySignInFailureMessage(new ApiError(401, 'unauthorized', 'Not authenticated'))
    ).toBe(m.passkeys_sign_in_not_registered_message())
    expect(passkeySignInFailureMessage(namedError('UnknownError', 'authenticator failed'))).toBe(
        m.passkeys_sign_in_failed_message()
    )
    // The forbidden generic sentence never becomes the sole explanation.
    const generic = passkeySignInFailureMessage(namedError('UnknownError', 'authenticator failed'))
    expect(generic).not.toBe(m.api_action_unfinished())
})
