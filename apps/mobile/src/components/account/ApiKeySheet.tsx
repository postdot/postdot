import {
    agentAutonomyLevels,
    defaultAgentAutonomy,
    summarizeAutonomy,
} from '@postdot/core/agent-autonomy'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { isAuthenticationError, readInstallationAccess } from '../../lib/api'
import {
    actionsOfLevel,
    adminActions,
    autonomyWords,
    changeKey,
    createKey,
    INSTALLATION_ACTION,
    isScopeComplete,
    KEY_DAYS,
    needsEveryProject,
    projectActions,
    type ApiKey,
    type KeyDays,
    type Reach,
} from '../../lib/api-keys'
import { queryKeys } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { ChoiceRow } from '../ChoiceRow'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { SubPage } from '../primitives/SubPage'
import { TextField } from '../primitives/TextField'
import { SecretBox } from '../SecretBox'
import { ErrorBanner, MutedText, Segmented } from '../ui'

const lasts: Readonly<Record<KeyDays, StudioMessageKey>> = {
    30: studioKey('api_keys_expiration_30_days'),
    90: studioKey('api_keys_expiration_90_days'),
    180: studioKey('api_keys_expiration_180_days'),
    365: studioKey('api_keys_expiration_365_days'),
}

/** A new key with what it may reach, or what an existing one may. The new key is shown once. */
export function ApiKeySheet({
    apiKey,
    onClose,
    onChanged,
}: {
    readonly apiKey: ApiKey | null
    readonly onClose: () => void
    readonly onChanged: () => void
}) {
    const { say, theme, locale, client, connection, projects, expireSession } = useApp()
    const [name, setName] = useState('')
    const [days, setDays] = useState<KeyDays>(180)
    const [reached, setReached] = useState<Reach>(apiKey?.projectAccess ?? 'all')
    const [actions, setActions] = useState<Reach>(
        apiKey?.actionAccess ?? actionsOfLevel(defaultAgentAutonomy, false)
    )
    const summary = summarizeAutonomy(actions)
    const [oneByOne, setOneByOne] = useState(!summary.standard)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    // Kept here and nowhere else: closing the sheet forgets it.
    const [token, setToken] = useState<string | null>(null)
    const access = useCachedQuery(connection === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(connection!, signal)
    )
    const isAdmin = access.data?.isAdmin === true
    const scope = { projects: reached, actions }

    async function save() {
        if (client === null || busy) return
        setBusy(true)
        setError(null)
        try {
            if (apiKey === null) {
                setToken(await createKey(client, { ...scope, name, days }))
                onChanged()
            } else {
                await changeKey(client, apiKey, scope)
                onChanged()
                onClose()
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(say(refusalWord(caught)))
        } finally {
            setBusy(false)
        }
    }

    const heading = (text: string) => (
        <Text
            accessibilityRole="header"
            style={{ color: theme.muted, fontFamily: fontFor(500, locale), fontSize: 13 }}>
            {text}
        </Text>
    )
    const reach = (
        value: Reach,
        set: (next: Reach) => void,
        words: { readonly all: string; readonly some: string }
    ) => (
        <View>
            <ChoiceRow
                only
                label={words.all}
                checked={value === 'all'}
                disabled={busy}
                onPress={() => set('all')}
            />
            <ChoiceRow
                only
                label={words.some}
                checked={value !== 'all'}
                disabled={busy}
                onPress={() => {
                    if (value === 'all') set([])
                }}
            />
        </View>
    )
    const box = (value: Reach, set: (next: Reach) => void, id: string, label: string) => {
        const chosen = value !== 'all' && value.includes(id)
        return (
            <ChoiceRow
                key={id}
                label={label}
                checked={chosen}
                disabled={busy || (id === INSTALLATION_ACTION && !isAdmin && !chosen)}
                onPress={() => {
                    if (value !== 'all')
                        set(chosen ? value.filter(one => one !== id) : [...value, id])
                }}
            />
        )
    }

    if (token !== null)
        return (
            <BottomSheet
                visible
                onClose={onClose}
                canDismiss={() => false}
                title={say('api_keys_title')}>
                <View style={{ gap: 14 }}>
                    <MutedText>{say('api_keys_show_once')}</MutedText>
                    <SecretBox text={token} />
                    <ActionButton label={say('api_keys_done')} onPress={onClose} />
                </View>
            </BottomSheet>
        )
    return (
        <SubPage
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={apiKey === null ? say('api_keys_create') : say('api_keys_edit_actions_title')}>
            <View style={{ gap: 18 }}>
                {apiKey === null ? (
                    <>
                        <TextField
                            label={say('api_keys_name')}
                            placeholder={say('api_keys_name_placeholder')}
                            value={name}
                            maxLength={100}
                            autoCapitalize="sentences"
                            editable={!busy}
                            onChangeText={setName}
                        />
                        <View style={{ gap: 8 }}>
                            {heading(say('api_keys_expiration'))}
                            <Segmented
                                label={say('api_keys_expiration')}
                                value={String(days)}
                                options={KEY_DAYS.map(value => ({
                                    value: String(value),
                                    label: say(lasts[value]),
                                }))}
                                onChange={value =>
                                    setDays(KEY_DAYS.find(one => String(one) === value) ?? 180)
                                }
                            />
                        </View>
                    </>
                ) : (
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 15,
                        }}>
                        {apiKey.name}
                    </Text>
                )}
                <View style={{ gap: 4 }}>
                    {heading(say('api_keys_scope'))}
                    {reach(reached, setReached, {
                        all: say('api_keys_scope_all'),
                        some: say('api_keys_scope_selected_label'),
                    })}
                    {reached === 'all' ? null : (
                        <View style={{ paddingStart: 32 }}>
                            {projects.map(project =>
                                box(reached, setReached, project.id, project.name)
                            )}
                        </View>
                    )}
                </View>
                <View style={{ gap: 4 }}>
                    {heading(say('agent_autonomy_label'))}
                    {agentAutonomyLevels.map(level => (
                        <ChoiceRow
                            key={level}
                            only
                            label={say(autonomyWords[level].label)}
                            note={say(autonomyWords[level].note)}
                            checked={!oneByOne && summary.autonomy === level}
                            disabled={busy}
                            onPress={() => {
                                setOneByOne(false)
                                setActions(
                                    actionsOfLevel(level, !oneByOne && summary.administration)
                                )
                            }}
                        />
                    ))}
                    <ChoiceRow
                        only
                        label={say('api_keys_action_access_selected')}
                        checked={oneByOne}
                        disabled={busy}
                        onPress={() => {
                            setOneByOne(true)
                            // The list opens on what the level gave, ready to be adjusted.
                            if (actions === 'all')
                                setActions([...projectActions, ...adminActions].map(([id]) => id))
                        }}
                    />
                    {!oneByOne ? (
                        <ChoiceRow
                            label={say('agent_administration_label')}
                            note={say('agent_administration_description')}
                            checked={summary.administration}
                            disabled={busy || summary.autonomy === 'read'}
                            onPress={() => {
                                if (summary.autonomy !== 'read')
                                    setActions(
                                        actionsOfLevel(summary.autonomy, !summary.administration)
                                    )
                            }}
                        />
                    ) : (
                        <View style={{ paddingStart: 32 }}>
                            {heading(say('api_keys_actions_project_group'))}
                            {projectActions.map(([id, label]) =>
                                box(actions, setActions, id, say(label))
                            )}
                            {heading(say('api_keys_actions_admin_group'))}
                            {adminActions.map(([id, label]) =>
                                box(actions, setActions, id, say(label))
                            )}
                            {isAdmin ? null : (
                                <MutedText>{say('api_keys_admin_role_required')}</MutedText>
                            )}
                        </View>
                    )}
                </View>
                {needsEveryProject(scope) ? (
                    <MutedText>{say('api_keys_all_projects_required_notice')}</MutedText>
                ) : null}
                {summary.administration ? (
                    <MutedText>{say('api_keys_anti_escalation_notice')}</MutedText>
                ) : null}
                {error === null ? null : <ErrorBanner message={error} />}
                <ActionButton
                    label={apiKey === null ? say('api_keys_create') : say('api_keys_save_actions')}
                    loading={busy}
                    disabled={busy || !isScopeComplete(scope)}
                    onPress={() => void save()}
                />
            </View>
        </SubPage>
    )
}
