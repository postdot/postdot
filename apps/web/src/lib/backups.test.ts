import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { backupFailureSummary, backupFailureText } from './backups'

const failure = (code: string) => ({ code, neededBytes: 9e9, freeBytes: 5e9 })

test('a copy that did not reach the bucket never reads as a backup that was not made', () => {
    const lastBackupAt = Date.UTC(2026, 11, 22)
    for (const text of [backupFailureText, backupFailureSummary]) {
        const copy = text(failure('bucket_unreachable'), lastBackupAt, 'en')
        expect(copy).toContain(m.backups_problem_copy())
        expect(copy).not.toContain('2')
        // A full disk is the other case: the date says how much there is to lose.
        expect(text(failure('disk_full'), lastBackupAt, 'en')).toContain('22')
        expect(text(failure('disk_full'), null, 'en')).toContain(m.backups_failure_never())
    }
})
