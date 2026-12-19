import { Button } from '@postdot/ui/components/button'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Switch } from '@postdot/ui/components/switch'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsSection,
    SettingsStatusLine,
    useTransientStatus,
} from '@/components/settings-layout'
import { api } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

type ComposerAssistSettings = Awaited<ReturnType<typeof api.getComposerAssistSettings>>

const queryKey = ['installation-composer-assist'] as const

/**
 * The installation switch for composer writing help, beside the assistant settings.
 * Off until an administrator turns it on; the composer also needs a configured model
 * and each person can opt out for themselves.
 */
export function ComposerAssistSettingsForm() {
    const client = useQueryClient()
    const query = useQuery({ queryKey, queryFn: () => api.getComposerAssistSettings() })
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.composer_assist_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return (
        <ComposerAssistFields
            initial={query.data}
            onSaved={value => client.setQueryData(queryKey, value)}
        />
    )
}

function ComposerAssistFields({
    initial,
    onSaved,
}: {
    readonly initial: ComposerAssistSettings
    readonly onSaved: (value: ComposerAssistSettings) => void
}) {
    const { locale } = useLanguage()
    const [enabled, setEnabled] = useState(initial.enabled)
    const [saved, setSaved] = useState(initial)
    const [pending, setPending] = useState(false)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const dirty = enabled !== saved.enabled
    const usageCount = Object.values(saved.usage).reduce((total, count) => total + count, 0)

    async function save(event: FormEvent) {
        event.preventDefault()
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            const value = await api.saveComposerAssistSettings({ enabled })
            setSaved(value)
            onSaved(value)
            setNotice(m.common_save())
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : m.composer_assist_failed())
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection id="composer-assist-settings" title={m.composer_assist_settings_title()}>
            <SettingsCard>
                <form onSubmit={event => void save(event)}>
                    <Field>
                        <div className="flex items-center justify-between gap-4">
                            <FieldLabel htmlFor="composer-assist-enabled">
                                {m.composer_assist_settings_enabled()}
                            </FieldLabel>
                            <Switch
                                id="composer-assist-enabled"
                                checked={enabled}
                                onCheckedChange={setEnabled}
                                disabled={pending}
                            />
                        </div>
                        <FieldDescription>
                            {m.composer_assist_settings_description()}
                        </FieldDescription>
                    </Field>
                    {usageCount > 0 ? (
                        <SettingsStatusLine>
                            {m.composer_assist_usage({
                                count: formatMessageNumber(usageCount, locale),
                            })}
                        </SettingsStatusLine>
                    ) : null}
                    {error !== null ? (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    ) : null}
                    {notice !== null ? <SettingsStatusLine>{notice}</SettingsStatusLine> : null}
                    {dirty ? (
                        <Button type="submit" size="sm" disabled={pending}>
                            {m.common_save()}
                        </Button>
                    ) : null}
                </form>
            </SettingsCard>
        </SettingsSection>
    )
}
