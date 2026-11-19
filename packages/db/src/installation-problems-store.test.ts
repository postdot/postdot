import { describe, expect, it } from 'bun:test'

import {
    createInstallationProblemsStore,
    genericProblemMessage,
    INSTALLATION_PROBLEM_MAX_ROWS,
    INSTALLATION_PROBLEM_RETENTION_MS,
    sanitizeProblemMessage,
    toSafeProblemMessage,
    type InstallationProblem,
} from './installation-problems-store'
import { runMigrations } from './migrations'
import { testEngines } from './sql/test-engines'

for (const engine of testEngines) {
    describe(`installation problems store (${engine.name})`, () => {
        async function withStore(
            run: (context: {
                readonly store: ReturnType<typeof createInstallationProblemsStore>
                readonly setNow: (timestamp: number) => void
            }) => Promise<void>,
            options?: { readonly maxRows?: number; readonly retentionMs?: number }
        ) {
            let currentNow = 1_750_000_000_000
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                const store = createInstallationProblemsStore(opened.database, {
                    now: () => currentNow,
                    ...options,
                })
                await run({
                    store,
                    setNow: timestamp => {
                        currentNow = timestamp
                    },
                })
            } finally {
                await opened.close()
            }
        }

        it('records problems and lists them newest first with cursor pagination', async () => {
            await withStore(async ({ store, setNow }) => {
                setNow(1_750_000_000_100)
                const first = await store.record({
                    id: 'prb_a',
                    source: 'publication',
                    code: 'publication_failed',
                    message: 'Publication delivery failed.',
                    projectId: 'proj_1',
                    subjectType: 'publication',
                    subjectId: 'pub_1',
                })

                setNow(1_750_000_000_200)
                const second = await store.record({
                    id: 'prb_b',
                    source: 'webhook',
                    code: 'webhook_paused',
                    message: 'A webhook was paused after 3 days of failed deliveries.',
                    projectId: 'proj_1',
                    subjectType: 'webhook',
                    subjectId: 'wh_1',
                })

                // Same timestamp tie-break orders by id descending
                const third = await store.record({
                    id: 'prb_c',
                    source: 'email',
                    code: 'email_refused',
                    message: 'The SMTP server refused the connection.',
                })

                expect(first.projectId).toBe('proj_1')
                expect(first.subjectType).toBe('publication')
                expect(first.subjectId).toBe('pub_1')
                expect(third.projectId).toBeNull()
                expect(third.subjectType).toBeNull()
                expect(third.subjectId).toBeNull()

                const page1 = await store.list({ limit: 2 })
                expect(page1.items.map(item => item.id)).toEqual([third.id, second.id])
                expect(page1.nextCursor).not.toBeNull()

                const page2 = await store.list({ limit: 2, before: page1.nextCursor })
                expect(page2.items.map(item => item.id)).toEqual([first.id])
                expect(page2.nextCursor).toBeNull()
            })
        })

        it('prunes rows older than 14 days in the same transaction', async () => {
            await withStore(async ({ store, setNow }) => {
                const start = 1_750_000_000_000
                setNow(start)
                await store.record({
                    id: 'prb_old',
                    source: 'worker',
                    code: 'worker_error',
                    message: 'Background worker encountered an error.',
                })

                setNow(start + INSTALLATION_PROBLEM_RETENTION_MS - 1_000)
                await store.record({
                    id: 'prb_recent',
                    source: 'worker',
                    code: 'worker_error',
                    message: 'Background worker encountered an error.',
                })

                setNow(start + INSTALLATION_PROBLEM_RETENTION_MS + 1_000)
                await store.record({
                    id: 'prb_newest',
                    source: 'worker',
                    code: 'worker_error',
                    message: 'Background worker encountered an error.',
                })

                const listed = await store.list({ limit: 10 })
                expect(listed.items.map(item => item.id)).toEqual(['prb_newest', 'prb_recent'])
            })
        })

        it('prunes to the maximum row limit keeping the newest rows', async () => {
            await withStore(
                async ({ store, setNow }) => {
                    const recorded: InstallationProblem[] = []
                    for (let index = 0; index < 8; index += 1) {
                        setNow(1_750_000_000_000 + index * 1_000)
                        recorded.push(
                            await store.record({
                                id: `prb_${String(index).padStart(3, '0')}`,
                                source: 'media',
                                code: 'media_failed',
                                message: 'Media processing failed.',
                            })
                        )
                    }

                    const listed = await store.list({ limit: 20 })
                    expect(listed.items.map(item => item.id)).toEqual([
                        'prb_007',
                        'prb_006',
                        'prb_005',
                        'prb_004',
                        'prb_003',
                    ])
                },
                { maxRows: 5 }
            )
        })

        it('enforces the default 500-row limit', async () => {
            await withStore(async ({ store, setNow }) => {
                const base = 1_750_000_000_000
                for (let index = 0; index < INSTALLATION_PROBLEM_MAX_ROWS + 3; index += 1) {
                    setNow(base + index)
                    await store.record({
                        id: `prb_${String(index).padStart(4, '0')}`,
                        source: 'worker',
                        code: 'worker_tick_error',
                        message: 'Background worker encountered an error.',
                    })
                }

                const collected: InstallationProblem[] = []
                let before: string | null = null
                for (;;) {
                    const page = await store.list({ limit: 200, before })
                    collected.push(...page.items)
                    if (page.nextCursor === null) break
                    before = page.nextCursor
                }

                expect(collected).toHaveLength(INSTALLATION_PROBLEM_MAX_ROWS)
                expect(collected[0]?.id).toBe('prb_0502')
                expect(collected.at(-1)?.id).toBe('prb_0003')
            })
        })

        it('sanitizes unsafe messages even when passed directly to record', async () => {
            await withStore(async ({ store }) => {
                const stored = await store.record({
                    source: 'email',
                    code: 'email_failed',
                    message: 'Could not send e-mail to alice@example.com with password=supersecret',
                })
                expect(stored.message).toBe(genericProblemMessage('email'))
            })
        })

        it('validates subject pair and cursor inputs', async () => {
            await withStore(async ({ store }) => {
                await expect(
                    store.record({
                        source: 'publication',
                        code: 'publication_failed',
                        subjectType: 'publication',
                    })
                ).rejects.toThrow('subjectType and subjectId')

                await expect(store.list({ before: 'invalid-cursor' })).rejects.toThrow(
                    'problem cursor is invalid'
                )
            })
        })
    })
}

describe('safe problem message helpers', () => {
    it('keeps allowlisted safe messages', () => {
        expect(
            toSafeProblemMessage(
                'sign_in',
                new Error('The provider answered HTTP 503 for its OpenID configuration')
            )
        ).toBe('The provider answered HTTP 503 for its OpenID configuration.')

        expect(
            toSafeProblemMessage(
                'webhook',
                'A webhook was paused after 3 days of failed deliveries.'
            )
        ).toBe('A webhook was paused after 3 days of failed deliveries.')
    })

    it('maps known system error codes to plain sentences', () => {
        const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:587'), {
            code: 'ECONNREFUSED',
        })
        expect(toSafeProblemMessage('email', refused)).toBe(
            'The remote server refused the connection.'
        )

        const noSpace = Object.assign(new Error('ENOSPC: no space left on device, write'), {
            code: 'ENOSPC',
        })
        expect(toSafeProblemMessage('storage', noSpace)).toBe(
            'There is not enough free disk space to complete the operation.'
        )
    })

    it('replaces arbitrary or sensitive errors with a generic sentence per source', () => {
        const leaks = [
            new Error('Sending failed for alice@example.com'),
            new Error('GET https://api.example.com/v1/post?access_token=abc123 failed'),
            new Error('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig'),
            new Error('Error: boom\n    at doWork (/app/src/worker.ts:42:10)'),
            new Error('Rejected post text: Buy our secret product launch tomorrow!'),
            new Error('SQLITE_CONSTRAINT: foreign key constraint failed'),
            new Error('{"secret":"value"}'),
        ]

        for (const error of leaks) {
            expect(toSafeProblemMessage('publication', error)).toBe(
                genericProblemMessage('publication')
            )
        }
    })

    it('rejects secrets, emails, query strings, stack traces, and em dashes in sanitizeProblemMessage', () => {
        expect(sanitizeProblemMessage('worker', 'Background worker failed.')).toBe(
            'Background worker failed.'
        )
        expect(sanitizeProblemMessage('worker', 'Worker failed \u2014 retrying')).toBe(
            genericProblemMessage('worker')
        )
        expect(
            sanitizeProblemMessage('email', 'Failed to send to bob@company.org.')
        ).toBe(genericProblemMessage('email'))
        expect(
            sanitizeProblemMessage('webhook', 'POST https://hooks.example.com/cb?token=xyz failed.')
        ).toBe(genericProblemMessage('webhook'))
    })
})
