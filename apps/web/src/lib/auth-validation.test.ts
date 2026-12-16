import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import {
    emailFieldError,
    nameFieldError,
    passwordFieldError,
    passwordMinimumLength,
} from './auth-validation'

test('a missing email is asked for in the interface language', () => {
    expect(emailFieldError('')).toBe(m.auth_email_required())
    // Spaces are not an address either, and the browser's own bubble is gone.
    expect(emailFieldError('   ')).toBe(m.auth_email_required())
})

test('a malformed address is caught before a round trip', () => {
    expect(emailFieldError('avery.morgan')).toBe(m.auth_email_invalid())
    expect(emailFieldError('avery@morgan')).toBe(m.auth_email_invalid())
    expect(emailFieldError('avery@example.test')).toBeUndefined()
    // Surrounding spaces come from a paste, not from the person.
    expect(emailFieldError('  avery@example.test ')).toBeUndefined()
})

test('a missing password is asked for', () => {
    expect(passwordFieldError('')).toBe(m.auth_password_required())
})

test('a new password must reach the minimum length, an existing one need not', () => {
    const short = 'a'.repeat(passwordMinimumLength - 1)
    const long = 'a'.repeat(passwordMinimumLength)
    expect(passwordFieldError(short, { choosing: true })).toBe(m.auth_password_too_short())
    expect(passwordFieldError(long, { choosing: true })).toBeUndefined()
    // Signing in with a password that predates the rule still reaches the server.
    expect(passwordFieldError(short)).toBeUndefined()
})

test('a missing name is asked for, and a blank name counts as missing', () => {
    expect(nameFieldError('')).toBe(m.auth_name_required())
    expect(nameFieldError('  ')).toBe(m.auth_name_required())
    expect(nameFieldError('Avery Morgan')).toBeUndefined()
})

test('every message is a sentence the person can act on', () => {
    const messages = [
        emailFieldError(''),
        emailFieldError('avery'),
        passwordFieldError(''),
        passwordFieldError('short', { choosing: true }),
        nameFieldError(''),
    ]
    for (const message of messages) {
        expect(message).toBeDefined()
        // ADR-103 §1: no generic failure sentence stands in for an explanation.
        expect(message).not.toBe(m.api_action_unfinished())
        expect(message).not.toBe(m.api_request_failed())
    }
})
