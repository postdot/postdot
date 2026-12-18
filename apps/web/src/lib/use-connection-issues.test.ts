import { describe, expect, test } from 'bun:test'

import {
    hasIssue,
    reportedIssues,
    withoutIssue,
    type ConnectionIssues,
} from './use-connection-issues'

type Field = 'siteUrl' | 'token'

describe('connection field issues', () => {
    test('keeps only the fields that need attention', () => {
        const reported = reportedIssues<Field>({
            siteUrl: 'Enter the address.',
            token: undefined,
        })
        expect(reported).toEqual({ siteUrl: 'Enter the address.' })
    })

    test('reports every invalid field at once rather than one at a time', () => {
        const reported = reportedIssues<Field>({
            siteUrl: 'Enter the address.',
            token: 'Enter the token.',
        })
        expect(Object.keys(reported)).toHaveLength(2)
        expect(reported.token).toBe('Enter the token.')
    })

    test('a form with no problem clears what it reported before', () => {
        expect(reportedIssues<Field>({ siteUrl: undefined, token: undefined })).toEqual({})
    })

    test('editing one field leaves the other field it was reported on', () => {
        const issues: ConnectionIssues<Field> = {
            siteUrl: 'Enter the address.',
            token: 'Enter the token.',
        }
        const next = withoutIssue<Field>(issues, 'siteUrl')
        expect(hasIssue(next, 'siteUrl')).toBe(false)
        expect(hasIssue(next, 'token')).toBe(true)
    })

    test('clearing an unreported field keeps the same object', () => {
        const issues: ConnectionIssues<Field> = { token: 'Enter the token.' }
        expect(withoutIssue<Field>(issues, 'siteUrl')).toBe(issues)
    })
})
