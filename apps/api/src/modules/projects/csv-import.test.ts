import { describe, expect, it } from 'bun:test'

import { DomainInvariantError } from '@postdot/core'
import { CadenceConflictError, PostCompositionConflictError } from '@postdot/db'

import { importRowErrorMessage } from './csv-import'

describe('import row error messages', () => {
    it('surfaces cadence, composition and domain refusal messages', () => {
        expect(importRowErrorMessage(new CadenceConflictError('confirm-me', []))).toBe(
            'Channel cadence requires explicit confirmation'
        )
        expect(importRowErrorMessage(new PostCompositionConflictError(['pub-1']))).toBe(
            'The post or publication drafts changed before the composition could be saved'
        )
        expect(
            importRowErrorMessage(
                new DomainInvariantError('invalid_time', 'scheduledAt must not be before now')
            )
        ).toBe('scheduledAt must not be before now')
    })

    it('collapses unknown failures to one generic message', () => {
        const generic =
            'This row could not be created. Check the text, channels and scheduled time, then import it again.'
        expect(importRowErrorMessage(new Error('sqlite disk full at /secret/path'))).toBe(generic)
        expect(importRowErrorMessage('boom')).toBe(generic)
        expect(importRowErrorMessage(undefined)).toBe(generic)
    })
})
