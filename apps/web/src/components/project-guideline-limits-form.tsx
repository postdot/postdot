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
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { lazyClient } from '@/lib/lazy-client'
import { parseLocalizedNumber } from '@/lib/localized-number'
import * as m from '@/paraglide/messages.js'

const queryKey = ['project-guideline-limits']
const route = lazyClient(() => client.api.settings.assistant['guideline-limits'])
type Limits = { maxEntries: number; maxCharacters: number }

function LimitsFields({ limits }: { readonly limits: Limits }) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const [maxEntries, setMaxEntries] = useState(String(limits.maxEntries))
    const [maxCharacters, setMaxCharacters] = useState(String(limits.maxCharacters))
    const save = useMutation({
        mutationFn: async () => {
            const entries = parseLocalizedNumber(maxEntries, locale)
            const characters = parseLocalizedNumber(maxCharacters, locale)
            const inRange = (value: number, range: { minimum: number; maximum: number }) =>
                Number.isFinite(value) &&
                Math.trunc(value) >= range.minimum &&
                Math.trunc(value) <= range.maximum
            if (
                !inRange(entries, projectGuidelineLimitRanges.maxEntries) ||
                !inRange(characters, projectGuidelineLimitRanges.maxCharacters)
            ) {
                throw new Error('guideline limits out of range')
            }
            return unwrap(
                await route.put({
                    maxEntries: Math.trunc(entries),
                    maxCharacters: Math.trunc(characters),
                })
            )
        },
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
                            type="text"
                            inputMode="numeric"
                            required
                            min={projectGuidelineLimitRanges.maxEntries.minimum}
                            max={projectGuidelineLimitRanges.maxEntries.maximum}
                            value={
                                Number.isFinite(Number(maxEntries))
                                    ? formatNumber(Number(maxEntries), locale)
                                    : maxEntries
                            }
                            onChange={event => {
                                const parsed = parseLocalizedNumber(event.target.value, locale)
                                setMaxEntries(
                                    Number.isFinite(parsed)
                                        ? String(Math.trunc(parsed))
                                        : event.target.value
                                )
                            }}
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
                            type="text"
                            inputMode="numeric"
                            required
                            min={projectGuidelineLimitRanges.maxCharacters.minimum}
                            max={projectGuidelineLimitRanges.maxCharacters.maximum}
                            value={
                                Number.isFinite(Number(maxCharacters))
                                    ? formatNumber(Number(maxCharacters), locale)
                                    : maxCharacters
                            }
                            onChange={event => {
                                const parsed = parseLocalizedNumber(event.target.value, locale)
                                setMaxCharacters(
                                    Number.isFinite(parsed)
                                        ? String(Math.trunc(parsed))
                                        : event.target.value
                                )
                            }}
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
