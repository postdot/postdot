import { describe, expect, it } from 'bun:test'

import { passwordProblem, setupKey } from './account'

describe('a new password', () => {
    it('is refused before it leaves the phone, for the first thing that is wrong', () => {
        expect(passwordProblem('', 'long enough', 'long enough')).toBe('account_password_required')
        expect(passwordProblem('old', 'long enough', 'another long one')).toBe(
            'auth_password_reset_mismatch'
        )
        expect(passwordProblem('old', 'short', 'short')).toBe('account_password_failed')
        expect(passwordProblem('old', 'long enough', 'long enough')).toBeNull()
    })
})

describe('the key of an authenticator', () => {
    it('is read out of the address wherever it stands', () => {
        expect(setupKey('otpauth://totp/Postdot:a%40b.c?secret=ABC234&issuer=Postdot')).toBe(
            'ABC234'
        )
        expect(setupKey('otpauth://totp/Postdot?issuer=Postdot&secret=XYZ')).toBe('XYZ')
        expect(setupKey('nothing')).toBe('')
    })
})
