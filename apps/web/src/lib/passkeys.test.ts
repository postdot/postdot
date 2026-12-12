import { expect, test } from 'bun:test'

import { isPasskeyUnavailable } from './passkeys'

test('a bare NotSupportedError from the browser counts as no authenticator', () => {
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

test('a cancelled prompt and unrelated failures are not "no authenticator"', () => {
    const cancelled = new Error('The user cancelled')
    cancelled.name = 'NotAllowedError'
    expect(isPasskeyUnavailable(cancelled)).toBe(false)
    expect(isPasskeyUnavailable(new Error('Network request failed'))).toBe(false)
    expect(isPasskeyUnavailable('no authenticator')).toBe(false)
    expect(isPasskeyUnavailable(null)).toBe(false)
})
