import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Switch } from '@postdot/ui/components/switch'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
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
                message={m.composer_assist_failed()}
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
                cause instanceof ComposerAssistError ? cause.message : m.composer_assist_failed()
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection title={m.composer_assist_settings_title()}>
            <SettingsCard>
                <Field>
                    <div className="flex items-center justify-between gap-4">
                        <FieldLabel htmlFor="composer-assist-preference-enabled">
                            {m.composer_assist_settings_enabled()}
                        </FieldLabel>
                        <Switch
                            id="composer-assist-preference-enabled"
                            checked={!optedOut}
                            onCheckedChange={enabled => void change(enabled)}
                            disabled={pending}
                        />
                    </div>
                    <FieldDescription>
                        {m.composer_assist_settings_description()}
                    </FieldDescription>
                </Field>
                {error !== null ? (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                ) : null}
                {notice !== null ? <SettingsStatusLine>{notice}</SettingsStatusLine> : null}
            </SettingsCard>
        </SettingsSection>
    )
}
