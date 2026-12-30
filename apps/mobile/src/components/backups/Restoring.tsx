import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { askRestore } from '../../lib/backup-files'
import { restorePhase, stepWord, type Backups, type RestorePhase } from '../../lib/backups'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { ActionButton } from '../primitives/ActionButton'
import { MutedText } from '../ui'
import { Progress } from './Progress'

const POLL_MS = 1_000
/** After this long without an answer, waiting is no longer the best advice. */
const SLOW_MS = 60_000

/**
 * Where a person waits while a restore replaces everything: for a moment there is no server, then
 * a server where nobody is signed in.
 */
export function Restoring({
    startedAt,
    restart,
    onFailed,
}: {
    readonly startedAt: number
    readonly restart: Backups['restart']
    readonly onFailed: () => void
}) {
    const { say, theme, locale, client, connection, expireSession } = useApp()
    const [phase, setPhase] = useState<RestorePhase>({
        kind: 'working',
        step: 'saving',
        doneBytes: 0,
        totalBytes: 0,
    })
    useEffect(() => {
        if (phase.kind === 'done' || phase.kind === 'failed') return
        if (client === null || connection === null) return
        const timer = setTimeout(() => {
            void askRestore({ client, ...connection }).then(answer =>
                // A new object each time, so that the next look is planned.
                setPhase({ ...restorePhase(answer, startedAt, phase, Date.now()) })
            )
        }, POLL_MS)
        return () => clearTimeout(timer)
    }, [phase, client, connection, startedAt])

    const [title, description] =
        phase.kind === 'done'
            ? [say('restoring_done_title'), say('restoring_done_description')]
            : phase.kind === 'failed'
              ? [say('restoring_failed_title'), say('restoring_failed_description')]
              : [say('restoring_title'), say('restoring_description')]
    return (
        <View style={{ padding: 20, gap: 14 }}>
            <Text
                accessibilityRole="header"
                accessibilityLiveRegion="polite"
                style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 20 }}>
                {title}
            </Text>
            <MutedText>{description}</MutedText>
            {phase.kind === 'working' ? (
                <Progress
                    label={say(stepWord(phase.step))}
                    doneBytes={phase.doneBytes}
                    totalBytes={phase.totalBytes}
                />
            ) : phase.kind === 'away' ? (
                <>
                    <Progress label={say('restoring_waiting')} doneBytes={0} totalBytes={0} />
                    {Date.now() - phase.since < SLOW_MS ? null : (
                        <>
                            <MutedText>{say('restoring_slow_description')}</MutedText>
                            <Text
                                selectable
                                style={{
                                    direction: 'ltr',
                                    color: theme.ink,
                                    fontFamily: 'monospace',
                                    fontSize: 13,
                                }}>
                                {restart === 'container'
                                    ? 'docker compose up -d'
                                    : 'sudo systemctl start postdot'}
                            </Text>
                        </>
                    )}
                </>
            ) : phase.kind === 'done' ? (
                // The accounts are those of the backup: this session means nothing any more.
                <ActionButton
                    label={say('restoring_done_action')}
                    onPress={() => void expireSession()}
                />
            ) : (
                <ActionButton label={say('restoring_failed_action')} onPress={onFailed} />
            )}
        </View>
    )
}
