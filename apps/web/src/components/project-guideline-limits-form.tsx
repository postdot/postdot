import { projectGuidelineLimitRanges } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { client, unwrap } from '@/lib/api-transport'
import { lazyClient } from '@/lib/lazy-client'
import * as m from '@/paraglide/messages.js'

const queryKey = ['project-guideline-limits']
const route = lazyClient(() => client.api.settings.assistant['guideline-limits'])
type Limits = { maxEntries: number; maxCharacters: number }

function LimitsFields({ limits }: { readonly limits: Limits }) {
    const queryClient = useQueryClient()
    const [maxEntries, setMaxEntries] = useState(String(limits.maxEntries))
    const [maxCharacters, setMaxCharacters] = useState(String(limits.maxCharacters))
    const save = useMutation({
        mutationFn: async () =>
            unwrap(
                await route.put({
                    maxEntries: Number(maxEntries),
                    maxCharacters: Number(maxCharacters),
                })
            ),
        onSuccess: value => queryClient.setQueryData(queryKey, value),
    })
    const changed =
        Number(maxEntries) !== limits.maxEntries || Number(maxCharacters) !== limits.maxCharacters
    return (
        <form
            className="space-y-2"
            onSubmit={event => {
                event.preventDefault()
                save.mutate()
            }}>
            <SettingsCard>
                <SettingsRow
                    htmlFor="guideline-max-entries"
                    title={m.guideline_settings_entries()}
                    control={
                        <Input
                            id="guideline-max-entries"
                            className="w-24"
                            type="number"
                            required
                            min={projectGuidelineLimitRanges.maxEntries.minimum}
                            max={projectGuidelineLimitRanges.maxEntries.maximum}
                            value={maxEntries}
                            onChange={event => setMaxEntries(event.target.value)}
                        />
                    }
                />
                <SettingsRow
                    htmlFor="guideline-max-characters"
                    title={m.guideline_settings_characters()}
                    control={
                        <Input
                            id="guideline-max-characters"
                            className="w-24"
                            type="number"
                            required
                            min={projectGuidelineLimitRanges.maxCharacters.minimum}
                            max={projectGuidelineLimitRanges.maxCharacters.maximum}
                            value={maxCharacters}
                            onChange={event => setMaxCharacters(event.target.value)}
                        />
                    }
                />
            </SettingsCard>
            {changed ? (
                <Button type="submit" size="sm" disabled={save.isPending}>
                    {m.common_save()}
                </Button>
            ) : null}
            {save.isError ? (
                <SettingsErrorState message={m.assistant_settings_save_failed()} />
            ) : null}
        </form>
    )
}

export function ProjectGuidelineLimitsForm() {
    const limits = useQuery({ queryKey, queryFn: async () => unwrap(await route.get()) })
    return (
        <SettingsSection
            id="project-guideline-limits"
            title={m.guideline_settings_title()}
            description={m.guideline_settings_description()}>
            {limits.data ? <LimitsFields limits={limits.data} /> : null}
            {limits.isPending ? (
                <p role="status" className="text-sm text-muted-foreground">
                    {m.common_loading()}
                </p>
            ) : null}
            {limits.isError ? (
                <SettingsErrorState
                    message={m.guideline_load_error()}
                    retryLabel={m.common_retry()}
                    onRetry={() => void limits.refetch()}
                />
            ) : null}
        </SettingsSection>
    )
}
