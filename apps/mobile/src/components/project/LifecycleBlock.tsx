import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import {
    changeLifecycle,
    consequences,
    isAnswered,
    isMoving,
    lifecycleRefusal,
    listArchivedProjects,
    noAnswers,
    readImpact,
    type LifecycleAction,
    type LifecycleAnswers,
    type LifecycleState,
    type ProjectImpact,
} from '../../lib/project-lifecycle'
import { invalidateProjectQueries, queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { ChoiceRow } from '../ChoiceRow'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { TextField } from '../primitives/TextField'
import { showToast } from '../Toast'
import { ErrorBanner, MutedText } from '../ui'
import { Block } from './Block'

/** How often a change that takes a while is looked at, as in Studio. */
const LOOK_AGAIN_MS = 1_500

const states: Readonly<Record<LifecycleState, StudioMessageKey>> = {
    active: studioKey('lifecycle_state_active'),
    archiving: studioKey('lifecycle_state_archiving'),
    archived: studioKey('lifecycle_state_archived'),
    deleting: studioKey('lifecycle_state_deleting'),
    deleted: studioKey('lifecycle_state_deleted'),
}

interface Asked {
    readonly action: 'archive' | 'delete'
    readonly project: ProjectImpact
}

/** Archives, brings back or deletes a project, after saying what each one touches. */
function useLifecycle(onChanged: (project: ProjectImpact, action: LifecycleAction) => void) {
    const { say, client, renewProjects, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    const [asked, setAsked] = useState<Asked | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function run(
        project: ProjectImpact,
        action: LifecycleAction,
        answers: LifecycleAnswers,
        inSheet: boolean
    ) {
        if (client === null || busy) return
        setBusy(true)
        setError(null)
        try {
            const after = await changeLifecycle(client, project, action, answers)
            setAsked(null)
            showToast(action === 'delete' ? say('lifecycle_receipt') : say(states[after.state]))
            await renewProjects().catch(() => undefined)
            onChanged(after, action)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else if (inSheet) {
                setError(say(lifecycleRefusal(caught)))
                // The next answer is given on what the project holds now.
                const now = await readImpact(client, project.id).catch(() => null)
                if (now !== null && action !== 'restore') setAsked({ action, project: now })
            } else showToast(say(lifecycleRefusal(caught)))
        } finally {
            invalidateProjectQueries(project.id)
            queryCache.invalidate(queryKeys.archivedProjects())
            setBusy(false)
        }
    }

    /** What it touches is read at the moment it is asked, and not when the page was opened. */
    async function ask(projectId: string, action: LifecycleAction) {
        if (client === null || busy) return
        setBusy(true)
        setError(null)
        let project: ProjectImpact | null = null
        try {
            project = await readImpact(client, projectId)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
        } finally {
            setBusy(false)
        }
        if (project === null) return showToast(say('lifecycle_refresh_required'))
        const current = project
        if (action === 'restore')
            return askBefore(
                {
                    destructive: false,
                    title: say('lifecycle_restore'),
                    detail: `${current.name}\n\n${say('lifecycle_restore_explanation')}`,
                    yes: say('lifecycle_restore'),
                    no: say('common_cancel'),
                },
                () => void run(current, 'restore', noAnswers, false)
            )
        // Something to check or to type needs more room than a question.
        if (action === 'delete' || current.pending > 0)
            return setAsked({ action, project: current })
        askBefore(
            {
                title: say('lifecycle_archive_project'),
                detail: [
                    current.name,
                    ...consequences(current, 'archive', false).map(sentence => say(...sentence)),
                ].join('\n\n'),
                yes: say('common_archive'),
                no: say('common_cancel'),
            },
            () => void run(current, 'archive', noAnswers, false)
        )
    }

    const sheet =
        asked === null ? null : (
            <LifecycleSheet
                asked={asked}
                busy={busy}
                error={error}
                onClose={() => setAsked(null)}
                onAgree={answers => void run(asked.project, asked.action, answers, true)}
            />
        )
    return { busy, ask, sheet }
}

function LifecycleSheet({
    asked: { action, project },
    busy,
    error,
    onClose,
    onAgree,
}: {
    readonly asked: Asked
    readonly busy: boolean
    readonly error: string | null
    readonly onClose: () => void
    readonly onAgree: (answers: LifecycleAnswers) => void
}) {
    const { say, theme, locale } = useApp()
    const [answers, setAnswers] = useState(noAnswers)
    const answer = (next: Partial<LifecycleAnswers>) => setAnswers(now => ({ ...now, ...next }))
    const label = action === 'delete' ? say('lifecycle_delete') : say('lifecycle_archive_project')
    return (
        <BottomSheet visible onClose={onClose} canDismiss={() => !busy} title={label}>
            <View style={{ gap: 14 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                        ...contentTextStyle(project.name),
                    }}>
                    {project.name}
                </Text>
                {consequences(project, action, answers.cancelPending).map(sentence => (
                    <Text
                        key={sentence[0]}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 22,
                        }}>
                        {say(...sentence)}
                    </Text>
                ))}
                {project.pending > 0 ? (
                    <ChoiceRow
                        label={say('lifecycle_cancel_pending')}
                        checked={answers.cancelPending}
                        disabled={busy}
                        onPress={() => answer({ cancelPending: !answers.cancelPending })}
                    />
                ) : null}
                {action === 'delete' && project.uncertain > 0 ? (
                    <ChoiceRow
                        label={say('lifecycle_ack_uncertain')}
                        checked={answers.acknowledgeUncertain}
                        disabled={busy}
                        onPress={() =>
                            answer({ acknowledgeUncertain: !answers.acknowledgeUncertain })
                        }
                    />
                ) : null}
                {action === 'delete' ? (
                    <TextField
                        label={say('lifecycle_confirm_name', { name: project.name })}
                        value={answers.confirmName}
                        editable={!busy}
                        onChangeText={confirmName => answer({ confirmName })}
                    />
                ) : null}
                {error === null ? null : <ErrorBanner message={error} />}
                <ActionButton
                    variant="destructive"
                    label={label}
                    loading={busy}
                    disabled={busy || !isAnswered(project, action, answers)}
                    onPress={() => onAgree(answers)}
                />
            </View>
        </BottomSheet>
    )
}

/** Archive and deletion close the page. Absent for whoever may do neither. */
export function LifecycleBlock({ onLeft }: { readonly onLeft: () => void }) {
    const router = useRouter()
    const { say, theme, client, projectId, projects, setProjectId } = useApp()
    const query = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.projectImpact(projectId),
        () => readImpact(client!, projectId!)
    )
    const { busy, ask, sheet } = useLifecycle((project, action) => {
        if (action === 'restore') return
        // The page of a project that is put away has nothing left to set.
        const next = projects.find(({ id }) => id !== project.id)
        onLeft()
        // It was the only one: the page of all projects brings one back, or makes another.
        if (next === undefined) router.push('/projects')
        else void setProjectId(next.id)
    })
    const state = query.data?.state
    const moving = state !== undefined && isMoving(state)
    const { refresh } = query
    useEffect(() => {
        if (!moving) return
        const timer = setInterval(() => void refresh(), LOOK_AGAIN_MS)
        return () => clearInterval(timer)
    }, [moving, refresh])

    if (projectId === null || query.data === null) return null
    if (query.data === undefined || state === undefined)
        return query.error === null ? null : (
            <ErrorBanner
                message={say('lifecycle_refresh_required')}
                onRetry={() => void refresh()}
            />
        )
    if (moving || state === 'deleted')
        return (
            <MutedText>
                {state === 'deleted'
                    ? say('lifecycle_done')
                    : query.data.cleanupPending > 0
                      ? say('lifecycle_cleanup_waiting')
                      : say('lifecycle_waiting')}
            </MutedText>
        )
    const archived = state === 'archived'
    return (
        <>
            <Block
                note={
                    archived
                        ? say('lifecycle_archived_notice')
                        : say('lifecycle_archive_project_description')
                }>
                <GroupedSection title={say('lifecycle_title')}>
                    <SettingsRow
                        icon={
                            <SolarIcon
                                name={archived ? 'restart' : 'folder'}
                                color={theme.muted}
                                size={22}
                            />
                        }
                        label={
                            archived ? say('lifecycle_restore') : say('lifecycle_archive_project')
                        }
                        showChevron={false}
                        disabled={busy}
                        onPress={() => void ask(projectId, archived ? 'restore' : 'archive')}
                    />
                    <SettingsRow
                        icon={<SolarIcon name="trash" color={theme.danger} size={22} />}
                        label={say('lifecycle_delete')}
                        destructive
                        showChevron={false}
                        disabled={busy}
                        onPress={() => void ask(projectId, 'delete')}
                    />
                </GroupedSection>
            </Block>
            {sheet}
        </>
    )
}

/** The projects put away, which the list of projects no longer shows. */
export function ArchiveBlock() {
    const { say, theme, client, projectId } = useApp()
    const query = useCachedQuery(client === null ? null : queryKeys.archivedProjects(), () =>
        listArchivedProjects(client!)
    )
    const { busy, ask, sheet } = useLifecycle(() => undefined)
    const archived = (query.data ?? []).filter(({ id }) => id !== projectId)
    if (archived.length === 0) return null
    return (
        <>
            <Block note={say('lifecycle_restore_explanation')}>
                <GroupedSection title={say('lifecycle_archives')}>
                    {archived.map(project => (
                        <MenuRow
                            key={project.id}
                            icon={<SolarIcon name="folder" color={theme.muted} size={22} />}
                            label={project.name}
                            value={say(states[project.state])}
                            disabled={busy || isMoving(project.state)}
                            groups={[
                                [
                                    {
                                        id: 'restore',
                                        icon: 'restart',
                                        label: say('lifecycle_restore'),
                                        onPress: () => void ask(project.id, 'restore'),
                                    },
                                ],
                                [
                                    {
                                        id: 'delete',
                                        icon: 'trash',
                                        destructive: true,
                                        label: say('lifecycle_delete'),
                                        onPress: () => void ask(project.id, 'delete'),
                                    },
                                ],
                            ]}
                        />
                    ))}
                </GroupedSection>
            </Block>
            {sheet}
        </>
    )
}
