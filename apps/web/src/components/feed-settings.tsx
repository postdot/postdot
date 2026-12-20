import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-feed-settings'] as const

/**
 * The installation feed switch: feeds reach the network on the installation's
 * behalf, so only an installation administrator controls whether any project
 * feed is checked. Turning it off stops every check; drafts already made stay.
 * The switch applies at once, like the GIF picker switch.
 */
export function FeedSettings() {
    useLanguage()
    const query = useQuery({ queryKey, queryFn: () => api.getFeedSettings() })

    return (
        <SettingsSection
            id="feed-settings"
            info={m.feeds_installation_description()}
            title={m.feeds_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.feeds_installation_load_failed_message()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <FeedSettingsForm initialEnabled={query.data.enabled} />
            )}
        </SettingsSection>
    )
}

function FeedSettingsForm({ initialEnabled }: { readonly initialEnabled: boolean }) {
    const client = useQueryClient()
    const router = useRouter()
    const [enabled, setEnabled] = useState(initialEnabled)
    const [error, setError] = useState<string | null>(null)
    const save = useMutation({
        mutationFn: (next: boolean) => api.saveFeedSettings(next),
        onSuccess: saved => {
            client.setQueryData(queryKey, saved)
            void router.invalidate()
            toast.add({
                id: 'installation-settings-saved',
                title: m.feeds_installation_saved_message(),
                type: 'success',
            })
        },
    })

    async function toggle(next: boolean) {
        if (save.isPending) return
        const previous = enabled
        setEnabled(next)
        setError(null)
        try {
            await save.mutateAsync(next)
        } catch (caught) {
            setEnabled(previous)
            setError(formatApiError(caught))
        }
    }

    return (
        <FeedSettingsSwitch
            enabled={enabled}
            error={error}
            pending={save.isPending}
            onToggleEnabled={next => void toggle(next)}
        />
    )
}

/** The switch row on its own, so its pending and checked states render without a query. */
export function FeedSettingsSwitch({
    enabled,
    error = null,
    pending = false,
    onToggleEnabled,
}: {
    readonly enabled: boolean
    readonly error?: string | null
    readonly pending?: boolean
    readonly onToggleEnabled: (next: boolean) => void
}) {
    return (
        <>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            aria-busy={pending}
                            checked={enabled}
                            disabled={pending}
                            id="feed-settings-enabled"
                            onCheckedChange={onToggleEnabled}
                        />
                    }
                    description={m.feeds_installation_enable_description()}
                    htmlFor="feed-settings-enabled"
                    title={m.feeds_installation_enable_label()}
                />
            </SettingsCard>
            {error ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
        </>
    )
}
