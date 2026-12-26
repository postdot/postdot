import type { PostdotClient } from '@postdot/client'
import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { createProject } from '../../lib/project-overviews'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import { managesWorkspace, readWorkspaces, type ListedWorkspace } from '../../lib/workspaces'
import { ActionButton } from '../primitives/ActionButton'
import { GroupedSection } from '../primitives/GroupedSection'
import { placePicture } from '../primitives/menu-types'
import { MenuRow } from '../primitives/MenuRow'
import { TextField } from '../primitives/TextField'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'

/**
 * Somebody just came in and no project is open to them: they make one where they may, or learn who
 * opens one to them.
 */
export function FirstProject({
    client,
    onMade,
    onLeave,
}: {
    readonly client: PostdotClient
    readonly onMade: (projectId: string) => Promise<void>
    readonly onLeave: () => void
}) {
    const { say, t } = useApp()
    const [places, setPlaces] = useState<readonly ListedWorkspace[] | null>(null)
    const [chosen, setChosen] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let live = true
        readWorkspaces(client)
            .then(({ workspaces }) => {
                if (live) setPlaces(workspaces.filter(({ role }) => managesWorkspace(role)))
            })
            .catch(caught => {
                if (live) setError(say(refusalWord(caught)))
            })
        return () => {
            live = false
        }
        // The words of an error do not call for another reading.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [client, attempt])

    const place = places?.find(({ id }) => id === chosen) ?? places?.[0]
    async function make() {
        if (busy || place === undefined || name.trim() === '') return
        setBusy(true)
        setError(null)
        try {
            const id = await createProject(client, {
                name: name.trim(),
                // Where the person is: a project's times are read on its own clock.
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                workspaceId: place.id,
            })
            await onMade(id)
        } catch (caught) {
            setError(say(refusalWord(caught)))
        } finally {
            setBusy(false)
        }
    }

    if (places === null)
        return error === null ? (
            <LoadingRow label={t('common_loading')} />
        ) : (
            <ErrorBanner
                message={error}
                onRetry={() => {
                    setError(null)
                    setAttempt(now => now + 1)
                }}
            />
        )
    if (place === undefined)
        return (
            <View style={{ gap: 16 }}>
                <MutedText>{t('no_project_open_to_you')}</MutedText>
                <ActionButton
                    variant="secondary"
                    label={say('app_sign_in_other_account_button')}
                    onPress={onLeave}
                />
            </View>
        )
    return (
        <View style={{ gap: 16 }}>
            <MutedText>{say('overview_create_first_project_description')}</MutedText>
            <TextField
                label={say('nav_project_name')}
                value={name}
                onChangeText={setName}
                maxLength={120}
                autoCapitalize="sentences"
                editable={!busy}
                testID="first-project-name"
                submit="go"
                onSubmit={() => void make()}
            />
            {places.length > 1 ? (
                <GroupedSection>
                    <MenuRow
                        label={say('nav_workspace')}
                        value={place.name}
                        disabled={busy}
                        groups={[
                            places.map(one => ({
                                id: one.id,
                                label: one.name,
                                picture: placePicture(one),
                                selected: one.id === place.id,
                                onPress: () => setChosen(one.id),
                            })),
                        ]}
                    />
                </GroupedSection>
            ) : null}
            {error === null ? null : <ErrorBanner message={error} />}
            <ActionButton
                label={say('nav_create_project')}
                loading={busy}
                disabled={busy || name.trim() === ''}
                onPress={() => void make()}
            />
        </View>
    )
}
