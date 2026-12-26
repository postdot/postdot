import { useState } from 'react'

import { listPasskeys, removePasskey, renamePasskey, type Passkey } from '../../lib/account'
import { askBefore, askName } from '../../lib/ask'
import { addPasskeyWithBrowser, readSignInWays } from '../../lib/browser-sign-in'
import type { Connection } from '../../lib/connection'
import { formatDate } from '../../lib/dates'
import { phoneBrowser, phoneName } from '../../lib/phone-browser'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { showToast } from '../Toast'

/** The passkeys of the person. The browser adds one, because only it can for any server. */
export function PasskeysBlock({ connection }: { readonly connection: Connection }) {
    const { say, theme, locale } = useApp()
    const [adding, setAdding] = useState(false)
    const passkeys = useCachedQuery(queryKeys.passkeys(), () => listPasskeys(connection))
    const ways = useCachedQuery(queryKeys.signInWays(), () => readSignInWays(connection.serverUrl))
    const studioUrl = ways.data?.passkeys === true ? ways.data.studioUrl : null
    const icon = <SolarIcon name="fingerprint" color={theme.muted} size={20} />

    async function change(work: () => Promise<unknown>, done?: string) {
        try {
            await work()
            if (done !== undefined) showToast(done)
        } catch {
            showToast(say('api_action_unfinished'))
        } finally {
            queryCache.invalidate(queryKeys.passkeys())
        }
    }

    async function add(studio: string) {
        if (adding) return
        setAdding(true)
        await change(async () => {
            if (await addPasskeyWithBrowser(studio, phoneName(), phoneBrowser))
                showToast(say('passkeys_added'))
        })
        setAdding(false)
    }

    const nameOf = (passkey: Passkey) => passkey.name?.trim() || say('passkeys_unnamed')

    // An older server, or one without encryption: there is nothing to show and nothing to add.
    if (studioUrl === null && (passkeys.data ?? []).length === 0) return null
    return (
        <GroupedSection title={say('passkeys_title')}>
            {(passkeys.data ?? []).map(passkey => (
                <MenuRow
                    key={passkey.id}
                    actions
                    icon={icon}
                    label={nameOf(passkey)}
                    detail={say('passkeys_added_on', {
                        date: formatDate(locale, new Date(passkey.createdAt).getTime()),
                    })}
                    groups={[
                        [
                            {
                                id: 'rename',
                                icon: 'pen',
                                label: say('passkeys_rename'),
                                onPress: () =>
                                    askName(
                                        {
                                            title: say('passkeys_rename_title'),
                                            value: passkey.name ?? '',
                                            maxLength: 60,
                                            yes: say('common_save'),
                                            no: say('common_cancel'),
                                        },
                                        name =>
                                            void change(() =>
                                                renamePasskey(connection, passkey.id, name)
                                            )
                                    ),
                            },
                        ],
                        [
                            {
                                id: 'remove',
                                icon: 'trash',
                                destructive: true,
                                label: say('passkeys_remove'),
                                onPress: () =>
                                    askBefore(
                                        {
                                            title: say('passkeys_remove_title', {
                                                name: nameOf(passkey),
                                            }),
                                            detail: say('passkeys_remove_description'),
                                            yes: say('passkeys_remove'),
                                            no: say('common_cancel'),
                                        },
                                        () =>
                                            void change(() => removePasskey(connection, passkey.id))
                                    ),
                            },
                        ],
                    ]}
                />
            ))}
            {studioUrl === null ? null : (
                <SettingsRow
                    icon={<SolarIcon name="plus" color={theme.muted} size={20} />}
                    label={say('passkeys_add')}
                    disabled={adding}
                    onPress={() => void add(studioUrl)}
                />
            )}
        </GroupedSection>
    )
}
