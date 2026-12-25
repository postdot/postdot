import { useState } from 'react'

import { isAuthenticationError } from '../../lib/api'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { readWritingHelpChoice, setWritingHelpChoice } from '../../lib/writing-help'
import { GroupedSection } from '../primitives/GroupedSection'
import { SwitchRow } from '../primitives/SwitchRow'
import { showToast } from '../Toast'

/** Turns the writing help of the composer off for this person, everywhere they sign in. */
export function WritingHelpBlock() {
    const { say, connection, expireSession } = useApp()
    const [asked, setAsked] = useState<boolean | null>(null)
    const choice = useCachedQuery(connection === null ? null : queryKeys.writingHelpChoice(), () =>
        readWritingHelpChoice(connection!)
    )
    if (connection === null || choice.data == null) return null
    const server = connection

    async function change(wanted: boolean) {
        setAsked(wanted)
        try {
            await setWritingHelpChoice(server, wanted)
            choice.mutate(wanted)
            queryCache.invalidate(queryKeys.writingHelp())
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say('common_settings_save_error_message'))
        } finally {
            setAsked(null)
        }
    }

    return (
        <GroupedSection title={say('composer_assist_settings_title')}>
            <SwitchRow
                label={say('composer_assist_settings_enabled')}
                hint={say('composer_assist_settings_description')}
                value={asked ?? choice.data}
                disabled={asked !== null}
                onChange={wanted => void change(wanted)}
            />
        </GroupedSection>
    )
}
