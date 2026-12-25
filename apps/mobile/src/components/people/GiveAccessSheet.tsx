import { useState } from 'react'
import { View } from 'react-native'

import type { ShareableRole } from '../../lib/project-care'
import { useApp } from '../../lib/state'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { SearchField } from '../primitives/SearchField'
import { SettingsRow } from '../primitives/SettingsRow'
import { ErrorBanner, Segmented } from '../ui'

export interface Choice {
    readonly id: string
    readonly name: string
    readonly second: string
}

/** From this many names on, looking for one takes longer than typing it. */
const SEARCHED_FROM = 9

/** Somebody or a group of the workspace, and what they may do in the project. */
export function GiveAccessSheet({
    title,
    choices,
    busy,
    error,
    onClose,
    onGive,
}: {
    readonly title: string
    readonly choices: readonly Choice[]
    readonly busy: boolean
    readonly error: string | null
    readonly onClose: () => void
    readonly onGive: (id: string, role: ShareableRole) => void
}) {
    const { say } = useApp()
    const [chosen, setChosen] = useState<string | null>(null)
    const [role, setRole] = useState<ShareableRole>('editor')
    const [typed, setTyped] = useState('')
    const words = typed.trim().toLowerCase()
    const shown = choices.filter(({ name, second }) =>
        `${name} ${second}`.toLowerCase().includes(words)
    )
    return (
        <BottomSheet visible onClose={onClose} canDismiss={() => !busy} title={title}>
            {error === null ? null : <ErrorBanner message={error} />}
            <View style={{ gap: 14 }}>
                <Segmented<ShareableRole>
                    label={say('access_project_invite_role')}
                    value={role}
                    options={[
                        { value: 'editor', label: say('access_project_role_editor') },
                        { value: 'viewer', label: say('access_project_role_viewer') },
                    ]}
                    onChange={setRole}
                />
                {choices.length < SEARCHED_FROM ? null : (
                    <SearchField
                        label={say('search_placeholder')}
                        value={typed}
                        onChangeText={setTyped}
                    />
                )}
                <View>
                    {shown.map(({ id, name, second }) => (
                        <SettingsRow
                            key={id}
                            label={name}
                            {...(second === '' ? {} : { value: second })}
                            selected={id === chosen}
                            showChevron={false}
                            disabled={busy}
                            onPress={() => setChosen(id)}
                        />
                    ))}
                </View>
                <ActionButton
                    label={say('people_add')}
                    loading={busy}
                    disabled={busy || chosen === null}
                    onPress={() => {
                        if (chosen !== null) onGive(chosen, role)
                    }}
                />
            </View>
        </BottomSheet>
    )
}
