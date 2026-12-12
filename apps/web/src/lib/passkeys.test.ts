import { expect, test } from 'bun:test'

import { isPasskeyUnavailable } from './passkeys'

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
