import { Button } from '@postdot/ui/components/button'
import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import { useEffect, useState } from 'react'

import { BackupProgress } from '@/components/backup-progress'
import type { BackupState } from '@/lib/api'
import { backupStepText } from '@/lib/backups'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const pollMs = 1_000
/** After this long without an answer, waiting is no longer the best advice. */
const slowMs = 60_000

type Phase =
    | {
          readonly kind: 'working'
          readonly step: 'saving' | 'stopping' | 'placing'
          readonly doneBytes: number
          readonly totalBytes: number
      }
    | { readonly kind: 'away'; readonly since: number }
    | { readonly kind: 'done' | 'failed' }

/**
 * Reads where the restore is from whoever answers: the server that saves the present state, the
 * one that puts the backup in place, or the restored one, which no longer knows this session.
 */
async function readPhase(since: number, previous: Phase): Promise<Phase> {
    const away: Phase = previous.kind === 'away' ? previous : { kind: 'away', since: Date.now() }
    const answer = await fetch('/api/settings/backups', { credentials: 'same-origin' }).catch(
        () => null
    )
    if (answer === null) return away
    if (answer.status === 401) return { kind: 'done' }
    const body = (await answer.json().catch(() => null)) as
        | (Partial<BackupState> & {
              readonly error?: { readonly code?: string }
              readonly progress?: { readonly doneBytes: number; readonly totalBytes: number } | null
          })
        | null
    if (body?.error?.code === 'restoring')
        return {
            kind: 'working',
            step: 'placing',
            doneBytes: body.progress?.doneBytes ?? 0,
            totalBytes: body.progress?.totalBytes ?? 0,
        }
    if (!answer.ok || body === null) return away
    if (body.activity?.kind === 'restore')
        return {
            kind: 'working',
            step: body.activity.step === 'stopping' ? 'stopping' : 'saving',
            doneBytes: body.activity.doneBytes,
            totalBytes: body.activity.totalBytes,
        }
    // Still signed in and nothing runs: the present state is the one in place.
    return body.lastRestore?.succeeded && body.lastRestore.at >= since
        ? { kind: 'done' }
        : { kind: 'failed' }
}

export function RestoringScreen({
    restart,
    since,
}: {
    readonly restart: BackupState['restart']
    readonly since: number
}) {
    useLanguage()
    const [phase, setPhase] = useState<Phase>({
        kind: 'working',
        step: 'saving',
        doneBytes: 0,
        totalBytes: 0,
    })
    const ended = phase.kind === 'done' || phase.kind === 'failed'

    useEffect(() => {
        if (ended) return
        const timer = setTimeout(() => {
            void readPhase(since, phase).then(next =>
                // A new object each time, so that the next look is planned.
                setPhase({ ...next })
            )
        }, pollMs)
        return () => clearTimeout(timer)
    }, [ended, phase, since])

    const title =
        phase.kind === 'done'
            ? m.restoring_done_title()
            : phase.kind === 'failed'
              ? m.restoring_failed_title()
              : m.restoring_title()
    const description =
        phase.kind === 'done'
            ? m.restoring_done_description()
            : phase.kind === 'failed'
              ? m.restoring_failed_description()
              : m.restoring_description()

    return (
        <main className="flex min-h-svh flex-col items-center bg-background px-6 pt-[22svh] pb-12">
            <div className="w-full max-w-md space-y-6">
                <PostdotLogo className="size-8" />
                <div className="space-y-1.5" role="status">
                    <h1 className="font-heading text-xl font-semibold">{title}</h1>
                    <p className="text-sm text-muted-foreground">{description}</p>
                </div>
                {phase.kind === 'working' ? (
                    <BackupProgress
                        doneBytes={phase.doneBytes}
                        label={backupStepText(phase.step)}
                        totalBytes={phase.totalBytes}
                    />
                ) : phase.kind === 'away' ? (
                    <Away restart={restart} since={phase.since} />
                ) : phase.kind === 'done' ? (
                    <Button
                        nativeButton={false}
                        render={
                            <a
                                href={`/login?${new URLSearchParams({
                                    continue: '/dashboard/settings/general#recovery-title',
                                })}`}
                            />
                        }>
                        {m.restoring_done_action()}
                    </Button>
                ) : (
                    <Button nativeButton={false} render={<a href="/dashboard/settings/backups" />}>
                        {m.restoring_failed_action()}
                    </Button>
                )}
            </div>
        </main>
    )
}

function Away({
    restart,
    since,
}: {
    readonly restart: BackupState['restart']
    readonly since: number
}) {
    const slow = Date.now() - since > slowMs
    if (restart === 'nobody') return <p className="text-sm font-medium">{m.restoring_nobody()}</p>
    return (
        <div className="space-y-4">
            <BackupProgress doneBytes={0} label={m.restoring_waiting()} totalBytes={0} />
            {slow ? (
                <div className="space-y-2 text-sm">
                    <p>{m.restoring_slow_description()}</p>
                    <code
                        className="block overflow-x-auto rounded-md bg-surface-inset px-3 py-2 text-xs"
                        dir="ltr">
                        {restart === 'container'
                            ? 'docker compose up -d'
                            : 'sudo systemctl start postdot'}
                    </code>
                </div>
            ) : null}
        </div>
    )
}
