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
    listArchives,
    noAnswers,
    readImpact,
    type LifecycleAction,
    type LifecycleAnswers,
    type LifecycleImpact,
    type LifecycleKind,
    type LifecycleState,
} from '../../lib/lifecycle'
import { invalidateProjectQueries, queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { readWorkspaces, managesWorkspace } from '../../lib/workspaces'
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

/** What is said of a project, and of a workspace with all its projects. */
const words = {
    project: {
        archive: studioKey('lifecycle_archive_project'),
        archiving: studioKey('lifecycle_archive_project_description'),
        deleting: studioKey('lifecycle_delete_project_description'),
        restoring: studioKey('lifecycle_restore_explanation'),
        archived: studioKey('lifecycle_archived_notice'),
    },
    workspace: {
        archive: studioKey('lifecycle_archive_workspace'),
        archiving: studioKey('lifecycle_archive_workspace_description'),
        deleting: studioKey('lifecycle_delete_workspace_description'),
        restoring: studioKey('lifecycle_restore_workspace_explanation'),
        archived: studioKey('lifecycle_restore_workspace_explanation'),
    },
} as const

interface Asked {
    readonly action: 'archive' | 'delete'
    readonly resource: LifecycleImpact
}

/** Archives, brings back or deletes, after saying what each one touches. */
function useLifecycle(onChanged: (resource: LifecycleImpact, action: LifecycleAction) => void) {
    const { say, client, renewProjects, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    const [asked, setAsked] = useState<Asked | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function run(
        resource: LifecycleImpact,
        action: LifecycleAction,
        answers: LifecycleAnswers,
        inSheet: boolean
    ) {
        if (client === null || busy) return
        setBusy(true)
        setError(null)
        try {
            const after = await changeLifecycle(client, resource, action, answers)
            setAsked(null)
            showToast(action === 'delete' ? say('lifecycle_receipt') : say(states[after.state]))
            await renewProjects().catch(() => undefined)
            onChanged(after, action)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else if (inSheet) {
                setError(say(lifecycleRefusal(caught)))
                // The next answer is given on what the project holds now.
                const now = await readImpact(client, resource.kind, resource.id).catch(() => null)
                if (now !== null && action !== 'restore') setAsked({ action, resource: now })
            } else showToast(say(lifecycleRefusal(caught)))
        } finally {
            if (resource.kind === 'project') invalidateProjectQueries(resource.id)
            else {
                // Every project of the workspace goes with it.
                queryCache.invalidate('project:')
                queryCache.invalidate(queryKeys.workspaces())
            }
            queryCache.invalidate(queryKeys.projectsHome())
            queryCache.invalidate(queryKeys.archives())
            setBusy(false)
        }
    }

    /** What it touches is read at the moment it is asked, and not when the page was opened. */
    async function ask(kind: LifecycleKind, id: string, action: LifecycleAction) {
        if (client === null || busy) return
        setBusy(true)
        setError(null)
        let resource: LifecycleImpact | null = null
        try {
            resource = await readImpact(client, kind, id)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
        } finally {
            setBusy(false)
        }
        if (resource === null) return showToast(say('lifecycle_refresh_required'))
        const current = resource
        if (action === 'restore')
            return askBefore(
                {
                    destructive: false,
                    title: say('lifecycle_restore'),
                    detail: `${current.name}\n\n${say(words[kind].restoring)}`,
                    yes: say('lifecycle_restore'),
                    no: say('common_cancel'),
                },
                () => void run(current, 'restore', noAnswers, false)
            )
        // Something to check or to type needs more room than a question.
        if (action === 'delete' || current.pending > 0 || current.isDefault === true)
            return setAsked({ action, resource: current })
        askBefore(
            {
                title: say(words[kind].archive),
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
                onAgree={answers => void run(asked.resource, asked.action, answers, true)}
            />
        )
    return { busy, ask, sheet }
}

function LifecycleSheet({
    asked: { action, resource },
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
    const { say, theme, locale, client } = useApp()
    const workspaces = useCachedQuery(
        client === null || resource.isDefault !== true ? null : queryKeys.workspaceList(),
        () => readWorkspaces(client!)
    )
    const replacements = (workspaces.data?.workspaces ?? []).filter(
        workspace => workspace.id !== resource.id && managesWorkspace(workspace.role)
    )
    const [answers, setAnswers] = useState(noAnswers)
    const answer = (next: Partial<LifecycleAnswers>) => setAnswers(now => ({ ...now, ...next }))
    const label = action === 'delete' ? say('lifecycle_delete') : say(words[resource.kind].archive)
    return (
        <BottomSheet visible onClose={onClose} canDismiss={() => !busy} title={label}>
            <View style={{ gap: 14 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                        ...contentTextStyle(resource.name),
                    }}>
                    {resource.name}
                </Text>
                {consequences(resource, action, answers.cancelPending).map(sentence => (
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
                {resource.pending > 0 ? (
                    <ChoiceRow
                        label={say('lifecycle_cancel_pending')}
                        checked={answers.cancelPending}
                        disabled={busy}
                        onPress={() => answer({ cancelPending: !answers.cancelPending })}
                    />
                ) : null}
                {action === 'delete' && resource.uncertain > 0 ? (
                    <ChoiceRow
                        label={say('lifecycle_ack_uncertain')}
                        checked={answers.acknowledgeUncertain}
                        disabled={busy}
                        onPress={() =>
                            answer({ acknowledgeUncertain: !answers.acknowledgeUncertain })
                        }
                    />
                ) : null}
                {resource.isDefault === true ? (
                    <View style={{ gap: 4 }}>
                        <MutedText>{say('lifecycle_replacement')}</MutedText>
                        {replacements.map(({ id, name }) => (
                            <ChoiceRow
                                key={id}
                                only
                                label={name}
                                checked={answers.replacementWorkspaceId === id}
                                disabled={busy}
                                onPress={() => answer({ replacementWorkspaceId: id })}
                            />
                        ))}
                        {replacements.length === 0 ? (
                            <MutedText>{say('lifecycle_error_replacement')}</MutedText>
                        ) : null}
                    </View>
                ) : null}
                {action === 'delete' ? (
                    <TextField
                        label={say('lifecycle_confirm_name', { name: resource.name })}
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
                    disabled={busy || !isAnswered(resource, action, answers)}
                    onPress={() => onAgree(answers)}
                />
            </View>
        </BottomSheet>
    )
}

/** Archive and deletion close the page. Absent for whoever may do neither. */
export function LifecycleBlock({
    kind,
    id,
    onLeft,
}: {
    readonly kind: LifecycleKind
    readonly id: string
    readonly onLeft: () => void
}) {
    const router = useRouter()
    const { say, theme, client, projects, projectId, setProjectId } = useApp()
    const key = kind === 'project' ? queryKeys.projectImpact(id) : queryKeys.workspaceImpact(id)
    const query = useCachedQuery(client === null ? null : key, () => readImpact(client!, kind, id))
    const { busy, ask, sheet } = useLifecycle((resource, action) => {
        if (action === 'restore') return
        // The page of what is put away has nothing left to set.
        const gone = (project: (typeof projects)[number]) =>
            (kind === 'project' ? project.id : project.workspaceId) === resource.id
        const next = projects.find(project => !gone(project))
        onLeft()
        // It was the last one: the page of all projects brings one back, or makes another.
        if (next === undefined) return router.push('/projects')
        if (projects.some(project => project.id === projectId && gone(project)))
            void setProjectId(next.id)
    })
    const state = query.data?.state
    const moving = state !== undefined && isMoving(state)
    const { refresh } = query
    useEffect(() => {
        if (!moving) return
        const timer = setInterval(() => void refresh(), LOOK_AGAIN_MS)
        return () => clearInterval(timer)
    }, [moving, refresh])

    if (query.data === null) return null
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
            <Block note={archived ? say(words[kind].archived) : say(words[kind].archiving)}>
                <GroupedSection title={say('lifecycle_title')}>
                    <SettingsRow
                        icon={
                            <SolarIcon
                                name={archived ? 'restart' : 'folder'}
                                color={theme.muted}
                                size={22}
                            />
                        }
                        label={archived ? say('lifecycle_restore') : say(words[kind].archive)}
                        showChevron={false}
                        disabled={busy}
                        onPress={() => void ask(kind, id, archived ? 'restore' : 'archive')}
                    />
                    <SettingsRow
                        icon={<SolarIcon name="trash" color={theme.danger} size={22} />}
                        label={say('lifecycle_delete')}
                        destructive
                        showChevron={false}
                        disabled={busy}
                        onPress={() => void ask(kind, id, 'delete')}
                    />
                </GroupedSection>
            </Block>
            {sheet}
        </>
    )
}

/** What was put away, which the lists no longer show. */
export function ArchiveBlock({
    kind,
    current,
}: {
    readonly kind: LifecycleKind
    /** The one whose page this is, which has its own rows. */
    readonly current: string
}) {
    const { say, theme, client } = useApp()
    const query = useCachedQuery(client === null ? null : queryKeys.archives(), () =>
        listArchives(client!)
    )
    const { busy, ask, sheet } = useLifecycle(() => undefined)
    const archived = (query.data ?? []).filter(one => one.kind === kind && one.id !== current)
    if (archived.length === 0) return null
    return (
        <>
            <Block note={say(words[kind].restoring)}>
                <GroupedSection title={say('lifecycle_archives')}>
                    {archived.map(resource => (
                        <MenuRow
                            key={resource.id}
                            icon={<SolarIcon name="folder" color={theme.muted} size={22} />}
                            label={resource.name}
                            value={say(states[resource.state])}
                            disabled={busy || isMoving(resource.state)}
                            groups={[
                                [
                                    {
                                        id: 'restore',
                                        icon: 'restart',
                                        label: say('lifecycle_restore'),
                                        onPress: () => void ask(kind, resource.id, 'restore'),
                                    },
                                ],
                                [
                                    {
                                        id: 'delete',
                                        icon: 'trash',
                                        destructive: true,
                                        label: say('lifecycle_delete'),
                                        onPress: () => void ask(kind, resource.id, 'delete'),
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
