import { useEffect, useRef, useState } from 'react'

import { readAccount } from '../../lib/account'
import { readInstallationAccess } from '../../lib/api'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { PasskeysBlock } from './PasskeysBlock'
import { PasswordSheet } from './PasswordSheet'
import { BackupCodesSheet, TwoFactorOffSheet, TwoFactorSetupSheet } from './TwoFactorSheets'

/** The password, the second step and the passkeys. Absent for somebody who signed in with an API key. */
export function SecurityBlock() {
    const { say, theme, connection } = useApp()
    const [opened, setOpened] = useState<'password' | 'set-up' | 'codes' | 'off' | null>(null)
    const session = connection?.credentials.kind === 'cookie'
    const account = useCachedQuery(session ? queryKeys.account() : null, () =>
        readAccount(connection!)
    )
    const access = useCachedQuery(session ? queryKeys.access() : null, signal =>
        readInstallationAccess(connection!, signal)
    )
    // Changing the password or the second step replaces the session. The account is read again once
    // the new one is in use: the server knows nobody under the old one.
    const readWith = useRef(connection)
    useEffect(() => {
        if (readWith.current === connection) return
        readWith.current = connection
        queryCache.invalidate(queryKeys.account())
    }, [connection])
    if (!session) return null
    const close = () => setOpened(null)
    const changed = () => queryCache.invalidate(queryKeys.account())
    const shield = <SolarIcon name="shield" color={theme.muted} size={20} />
    return (
        <>
            <GroupedSection title={say('account_security')}>
                <SettingsRow
                    icon={<SolarIcon name="key" color={theme.muted} size={20} />}
                    label={say('account_change_password')}
                    onPress={() => setOpened('password')}
                />
                {account.data?.twoFactorEnabled === true ? (
                    <MenuRow
                        actions
                        icon={shield}
                        label={say('two_factor_title')}
                        detail={say('two_factor_description_on')}
                        groups={[
                            [
                                {
                                    id: 'codes',
                                    icon: 'restart',
                                    label: say('two_factor_new_backup_codes'),
                                    onPress: () => setOpened('codes'),
                                },
                            ],
                            [
                                {
                                    id: 'off',
                                    icon: 'close',
                                    destructive: true,
                                    label: say('two_factor_turn_off'),
                                    onPress: () => setOpened('off'),
                                },
                            ],
                        ]}
                    />
                ) : (
                    <SettingsRow
                        icon={shield}
                        label={say('two_factor_title')}
                        disabled={account.data == null}
                        onPress={() => setOpened('set-up')}
                    />
                )}
            </GroupedSection>
            <PasskeysBlock connection={connection!} />
            {opened === 'password' ? <PasswordSheet onClose={close} /> : null}
            {opened === 'set-up' ? (
                <TwoFactorSetupSheet onClose={close} onChanged={changed} />
            ) : null}
            {opened === 'codes' ? <BackupCodesSheet onClose={close} /> : null}
            {opened === 'off' ? (
                <TwoFactorOffSheet
                    required={access.data?.twoFactorRequired === true}
                    onClose={close}
                    onChanged={changed}
                />
            ) : null}
        </>
    )
}
