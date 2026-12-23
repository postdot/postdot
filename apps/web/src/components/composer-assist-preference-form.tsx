import { Switch } from '@postdot/ui/components/switch'
import { StarsMinimalisticIcon } from '@solar-icons/react/linear/stars-minimalistic'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
    useTransientStatus,
} from '@/components/settings-layout'
import {
    ComposerAssistError,
    saveComposerAssistPreference,
    useComposerAssistStatus,
} from '@/lib/composer-assist'
import * as m from '@/paraglide/messages.js'

/**
 * The person's own writing-help preference, in personal settings. Opting out hides
 * every spark in the composer, so turning back on lives here rather than behind a
 * spark nobody can reach. The switch follows the saved preference only: a failed
 * save leaves it where it was and says so.
 */
export function ComposerAssistPreferenceForm() {
    const query = useComposerAssistStatus()
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.common_settings_load_error_message()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return <ComposerAssistPreferenceFields optedOut={query.data.optedOut} />
}

function ComposerAssistPreferenceFields({ optedOut }: { readonly optedOut: boolean }) {
    const client = useQueryClient()
    const [pending, setPending] = useState(false)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)

    async function change(enabled: boolean) {
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            await saveComposerAssistPreference(!enabled)
            await client.invalidateQueries({ queryKey: ['composer-assist-status'] })
            setNotice(m.common_save())
        } catch (cause) {
            setError(
                cause instanceof ComposerAssistError
                    ? cause.message
                    : m.common_settings_save_error_message()
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection id="composer-assist-preference" title={m.composer_assist_settings_title()}>
            <SettingsCard>
                <SettingsRow
                    icon={<StarsMinimalisticIcon aria-hidden="true" />}
                    htmlFor="composer-assist-preference-enabled"
                    title={m.composer_assist_settings_enabled()}
                    description={m.composer_assist_settings_description()}
                    control={
                        <Switch
                            id="composer-assist-preference-enabled"
                            checked={!optedOut}
                            onCheckedChange={enabled => void change(enabled)}
                            disabled={pending}
                        />
                    }
                />
                {error !== null ? (
                    <p role="alert" className="px-4 pb-3 text-sm text-destructive">
                        {error}
                    </p>
                ) : null}
                {notice !== null ? (
                    <div className="px-4 pb-3">
                        <SettingsStatusLine>{notice}</SettingsStatusLine>
                    </div>
                ) : null}
            </SettingsCard>
        </SettingsSection>
    )
}
