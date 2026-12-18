/**
 * Designed validation for the anonymous auth forms. Studio explains a mistake
 * beside the field that carries it, in the product's own words and locale,
 * so the browser never raises its own bubble over half a page (ADR-103 §1).
 * Kept out of the components so sign-in, password reset and the auth form
 * check the same rule and say the same sentence.
 */

import * as m from '@/paraglide/messages.js'

export interface AuthFieldErrors {
    readonly bootstrapToken?: string
    readonly email?: string
    readonly name?: string
    readonly password?: string
}

/** The shortest password Better Auth accepts, shown rather than rejected by the browser. */
export const passwordMinimumLength = 8

/** Enough of a shape to catch a typo before a round trip, not a mail RFC. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u

export function emailFieldError(value: string): string | undefined {
    const email = value.trim()
    if (email === '') return m.auth_email_required()
    if (!EMAIL_SHAPE.test(email)) return m.auth_email_invalid()
    return undefined
}

/**
 * A new password must also reach the minimum length here, because the person
 * is choosing one. A short password stays accepted on sign-in: an existing
 * account may predate the rule, and the server has the last word.
 */
export function passwordFieldError(
    value: string,
    options: { readonly choosing?: boolean } = {}
): string | undefined {
    if (value === '') return m.auth_password_required()
    if (options.choosing === true && value.length < passwordMinimumLength) {
        return m.auth_password_too_short()
    }
    return undefined
}

export function nameFieldError(value: string): string | undefined {
    return value.trim() === '' ? m.auth_name_required() : undefined
}
