import {
    checkLinksPageContent,
    linksPageAccents,
    linksPageAddress,
    linksPageAppearances,
    linksPageLimits,
    linksPageNameProblem,
    normalizeLinksPageName,
    type LinksPageAccent,
    type LinksPageAppearance,
    type LinksPageContent,
} from '@postdot/core'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { Switch } from '@postdot/ui/components/switch'
import { Textarea } from '@postdot/ui/components/textarea'
import { toast } from '@postdot/ui/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@postdot/ui/components/toggle-group'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useState } from 'react'

import { PageFrame } from '@/components/page-frame'
import { ProjectSettingsTabs } from '@/components/project-settings-tabs'
import { QueryErrorState } from '@/components/query-error-state'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
} from '@/components/settings-layout'
import { UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { ApiError, formatApiError } from '@/lib/api'
import { copyToClipboard } from '@/lib/clipboard'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import {
    linksPageBase,
    linksPageKey,
    previewLinksPage,
    readLinksPage,
    readLinksPageChannels,
    saveLinksPage,
    type LinksPageChannel,
    type LinksPageDraft,
    type LinksPageState,
} from '@/lib/links-page'
import * as m from '@/paraglide/messages.js'

import { LinksPageFrame } from './links-page-frame'
import { LinksPageLinks } from './links-page-links'
import { LinksPagePosts } from './links-page-posts'

const accentNames: Readonly<Record<LinksPageAccent, () => string>> = {
    ink: m.links_page_black_label,
    blue: m.campaign_color_blue_label,
    violet: m.campaign_color_violet_label,
    pink: m.campaign_color_pink_label,
    red: m.links_page_red_label,
    orange: m.links_page_orange_label,
    green: m.campaign_color_green_label,
    teal: m.links_page_teal_label,
}
const appearanceNames: Readonly<Record<LinksPageAppearance, () => string>> = {
    auto: m.common_automatic,
    light: m.theme_option_light,
    dark: m.theme_option_dark,
    color: m.campaign_color_label,
}
const nameMessages = {
    length: m.links_page_name_length_message,
    characters: m.links_page_name_characters_message,
    reserved: m.links_page_name_reserved_message,
} as const

export function LinksPageSettings() {
    useLanguage()
    const { project } = useProjectDashboard()
    const page = useQuery({
        queryKey: linksPageKey(project.id),
        queryFn: () => readLinksPage(project.id),
    })
    const channels = useQuery({
        queryKey: [...linksPageKey(project.id), 'channels'],
        queryFn: () => readLinksPageChannels(project.id),
    })
    return (
        <PageFrame
            column="management"
            tabs={<ProjectSettingsTabs active="links-page" />}
            title={m.nav_project_configuration()}>
            {page.data && channels.data ? (
                <LinksPageEditor key={project.id} channels={channels.data} state={page.data} />
            ) : page.isError || channels.isError ? (
                <QueryErrorState
                    onRetry={() => {
                        void page.refetch()
                        void channels.refetch()
                    }}
                />
            ) : (
                <SettingsLoadingState label={m.links_page_title()} rows={5} />
            )}
        </PageFrame>
    )
}

function LinksPageEditor({
    channels,
    state,
}: {
    readonly channels: readonly LinksPageChannel[]
    readonly state: LinksPageState
}) {
    const { locale } = useLanguage()
    const { access, project } = useProjectDashboard()
    const queryClient = useQueryClient()
    const id = useId()
    const { page } = state
    const base = useMemo(() => linksPageBase(state, channels), [state, channels])
    const [draft, setDraft] = useState<LinksPageDraft | null>(null)
    const { content, name: typedName } = draft ?? base
    const name = normalizeLinksPageName(typedName)
    const nameProblem = linksPageNameProblem(name)
    const { problems } = checkLinksPageContent(content)
    const canEdit = state.canEdit && access.canWrite()
    const canPublish = state.canPublish && access.canWrite()

    const edit = (patch: Partial<LinksPageContent>) =>
        setDraft(current => ({
            revision: (current ?? base).revision,
            name: (current ?? base).name,
            content: { ...(current ?? base).content, ...patch },
        }))
    // Undoing every change by hand leaves nothing to save.
    const dirty =
        draft !== null &&
        (draft.name !== base.name || JSON.stringify(draft.content) !== JSON.stringify(base.content))

    const save = useMutation({
        mutationFn: (enabled?: boolean) => saveLinksPage(project.id, state, draft ?? base, enabled),
        onSuccess: saved => {
            queryClient.setQueryData(linksPageKey(project.id), saved)
            setDraft(null)
        },
        onError: async error => {
            access.reportRefusal(error)
            if (!(error instanceof ApiError) || error.code !== 'links_page_changed') return
            // The person has been told: their next save is made on what the other one kept.
            const { page: theirs } = await queryClient.fetchQuery({
                queryKey: linksPageKey(project.id),
                queryFn: () => readLinksPage(project.id),
                staleTime: 0,
            })
            setDraft(current => current && { ...current, revision: theirs.revision })
        },
    })
    const code = save.error instanceof ApiError ? save.error.code : null
    const taken = code === 'links_page_name_taken'
    const failure = !save.isError
        ? null
        : code === 'links_page_changed'
          ? m.links_page_conflict_message()
          : taken
            ? m.links_page_name_taken_message()
            : formatApiError(save.error)

    // A link still being written is left out, so that the rest of the page can be seen.
    const shown = useSettled(
        useMemo(
            () => ({
                ...content,
                title: content.title.slice(0, linksPageLimits.title),
                description: content.description.slice(0, linksPageLimits.description),
                links: content.links.filter(
                    link => link.label.trim() !== '' && linksPageAddress(link.url) !== null
                ),
            }),
            [content]
        )
    )
    const preview = useQuery({
        queryKey: [...linksPageKey(project.id), 'preview', shown, locale],
        queryFn: () => previewLinksPage(project.id, shown, locale),
        placeholderData: keepPreviousData,
        enabled: state.canEdit,
        gcTime: 0,
    })

    const site =
        page.url === null
            ? window.location.origin
            : new URL(page.url, window.location.origin).origin
    const saved = page.name !== null && page.name === name
    const address = `${site}/l/${page.name ?? name}`
    const nameMessage = taken
        ? m.links_page_name_taken_message()
        : nameProblem !== null && typedName !== ''
          ? nameMessages[nameProblem]()
          : null
    const publicTitle = `${id}-public`

    return (
        <div className="grid items-start gap-x-10 gap-y-10 page-lg:grid-cols-[minmax(0,1fr)_24.375rem]">
            <div className="min-w-0 space-y-10">
                <SettingsSection
                    id={`${id}-address`}
                    info={m.links_page_description()}
                    title={m.links_page_title()}>
                    <SettingsCard>
                        <SettingsRow
                            title={<span id={publicTitle}>{m.links_page_public_label()}</span>}
                            description={
                                page.enabled
                                    ? m.links_page_public_on_description()
                                    : m.links_page_public_off_description()
                            }
                            control={
                                <Switch
                                    aria-labelledby={publicTitle}
                                    checked={page.enabled}
                                    disabled={
                                        !canPublish ||
                                        save.isPending ||
                                        // Turning it off never waits for a correction.
                                        (!page.enabled &&
                                            (nameProblem !== null || problems.length > 0))
                                    }
                                    onCheckedChange={enabled => save.mutate(enabled)}
                                />
                            }
                        />
                        <div className="px-4 py-3">
                            <Label className="mb-1.5" htmlFor={`${id}-name`}>
                                {m.browser_address()}
                            </Label>
                            <div className="flex items-center gap-1.5">
                                <div className="flex min-w-0 flex-1 items-center" dir="ltr">
                                    <span className="max-w-[45%] shrink-0 truncate pe-1 text-sm text-muted-foreground">
                                        {new URL(site).host}/l/
                                    </span>
                                    <Input
                                        id={`${id}-name`}
                                        aria-describedby={`${id}-name-note`}
                                        aria-invalid={nameMessage !== null || undefined}
                                        autoCapitalize="none"
                                        autoComplete="off"
                                        disabled={!canPublish}
                                        maxLength={linksPageLimits.nameMax}
                                        spellCheck={false}
                                        value={typedName}
                                        onChange={event => {
                                            if (taken) save.reset()
                                            setDraft({
                                                revision: (draft ?? base).revision,
                                                name: event.target.value,
                                                content,
                                            })
                                        }}
                                    />
                                </div>
                                <IconButton
                                    label={m.links_page_copy_label()}
                                    disabled={!saved}
                                    variant="ghost"
                                    onClick={async () => {
                                        const copied = await copyToClipboard(address)
                                        toast.add(
                                            copied
                                                ? {
                                                      title: m.links_page_copied_message(),
                                                      type: 'success',
                                                  }
                                                : {
                                                      title: m.common_copy_unavailable(),
                                                      type: 'error',
                                                  }
                                        )
                                    }}>
                                    <CopyIcon aria-hidden="true" />
                                </IconButton>
                                {page.enabled ? (
                                    <IconButton
                                        label={m.links_page_open_label()}
                                        nativeButton={false}
                                        render={
                                            <a href={address} rel="noreferrer" target="_blank" />
                                        }
                                        variant="ghost">
                                        <ArrowRightUpIcon aria-hidden="true" />
                                    </IconButton>
                                ) : null}
                            </div>
                            <p
                                id={`${id}-name-note`}
                                role={nameMessage === null ? undefined : 'alert'}
                                className={
                                    nameMessage === null
                                        ? 'mt-1.5 text-xs text-muted-foreground empty:hidden'
                                        : 'mt-1.5 text-xs text-state-failed'
                                }>
                                {nameMessage ??
                                    (!state.canPublish
                                        ? m.links_page_owner_note()
                                        : page.publishedAt !== null && !saved
                                          ? m.links_page_name_kept_note()
                                          : null)}
                            </p>
                        </div>
                    </SettingsCard>
                    {page.revision === 0 && base.content.channelIds.length > 0 && canPublish ? (
                        <SettingsStatusLine>{m.links_page_start_note()}</SettingsStatusLine>
                    ) : null}
                    {failure !== null && !dirty ? (
                        <p role="alert" className="text-sm text-state-failed">
                            {failure}
                        </p>
                    ) : null}
                </SettingsSection>

                <SettingsSection id={`${id}-about`} title={m.links_page_about_heading()}>
                    <SettingsCard className="space-y-4 px-4 py-4">
                        <div>
                            <Label className="mb-1.5" htmlFor={`${id}-title`}>
                                {m.editor_source_headline()}
                            </Label>
                            <Input
                                id={`${id}-title`}
                                dir="auto"
                                disabled={!canEdit}
                                maxLength={linksPageLimits.title}
                                placeholder={project.name}
                                value={content.title}
                                onChange={event => edit({ title: event.target.value })}
                            />
                        </div>
                        <div>
                            <Label className="mb-1.5" htmlFor={`${id}-description`}>
                                {m.bluesky_link_card_description()}
                            </Label>
                            <Textarea
                                id={`${id}-description`}
                                dir="auto"
                                disabled={!canEdit}
                                maxLength={linksPageLimits.description}
                                rows={3}
                                value={content.description}
                                onChange={event => edit({ description: event.target.value })}
                            />
                        </div>
                    </SettingsCard>
                </SettingsSection>

                <SettingsSection id={`${id}-links`} title={m.links_page_links_heading()}>
                    <SettingsCard className="px-4 py-3">
                        <LinksPageLinks
                            disabled={!canEdit}
                            links={content.links}
                            problems={problems}
                            onChange={links => edit({ links })}
                        />
                    </SettingsCard>
                </SettingsSection>

                <SettingsSection id={`${id}-posts`} title={m.links_page_posts_heading()}>
                    <SettingsCard>
                        <LinksPagePosts
                            channels={channels}
                            content={content}
                            disabled={!canEdit}
                            posts={preview.data?.posts ?? []}
                            onChange={edit}
                        />
                    </SettingsCard>
                </SettingsSection>

                <SettingsSection id={`${id}-look`} title={m.links_page_look_heading()}>
                    <SettingsCard>
                        <div className="px-4 py-3">
                            <ToggleGroup
                                aria-label={m.links_page_look_heading()}
                                className="flex-wrap gap-0.5"
                                disabled={!canEdit}
                                value={[content.appearance]}
                                onValueChange={([next]) => {
                                    if (next) edit({ appearance: next as LinksPageAppearance })
                                }}>
                                {linksPageAppearances.map(appearance => (
                                    <ToggleGroupItem
                                        key={appearance}
                                        className="rounded-md"
                                        value={appearance}>
                                        {appearanceNames[appearance]()}
                                    </ToggleGroupItem>
                                ))}
                            </ToggleGroup>
                        </div>
                        <SettingsRow
                            title={m.links_page_accent_label()}
                            control={
                                <div
                                    role="group"
                                    aria-label={m.links_page_accent_label()}
                                    className="flex flex-wrap items-center gap-2">
                                    {(
                                        Object.entries(linksPageAccents) as [
                                            LinksPageAccent,
                                            string,
                                        ][]
                                    ).map(([accent, color]) => (
                                        <button
                                            key={accent}
                                            type="button"
                                            aria-label={accentNames[accent]()}
                                            aria-pressed={content.accent === accent}
                                            className="size-6 rounded-full outline-none ring-offset-2 ring-offset-surface-raised transition-shadow focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-foreground dark:border dark:border-border"
                                            disabled={!canEdit}
                                            style={{ backgroundColor: color }}
                                            onClick={() => edit({ accent })}
                                        />
                                    ))}
                                </div>
                            }
                        />
                        <SettingsRow
                            htmlFor={`${id}-credit`}
                            title={m.links_page_credit_label()}
                            control={
                                <Switch
                                    id={`${id}-credit`}
                                    checked={content.showCredit}
                                    disabled={!canEdit}
                                    onCheckedChange={showCredit => edit({ showCredit })}
                                />
                            }
                        />
                        <SettingsRow
                            htmlFor={`${id}-indexing`}
                            title={m.links_page_indexing_label()}
                            control={
                                <Switch
                                    id={`${id}-indexing`}
                                    checked={content.allowIndexing}
                                    disabled={!canEdit}
                                    onCheckedChange={allowIndexing => edit({ allowIndexing })}
                                />
                            }
                        />
                    </SettingsCard>
                </SettingsSection>
            </div>

            {state.canEdit ? (
                <section
                    aria-label={m.builder_preview()}
                    className="flex flex-col items-center gap-3 page-lg:sticky page-lg:top-20">
                    {preview.isError ? (
                        <SettingsErrorState
                            message={m.links_page_preview_error_message()}
                            retryLabel={m.common_retry()}
                            onRetry={() => void preview.refetch()}
                        />
                    ) : null}
                    <LinksPageFrame
                        className="h-170 page-lg:h-[min(47.5rem,calc(100dvh-7rem))]"
                        html={preview.data?.html ?? null}
                    />
                </section>
            ) : null}
            {dirty ? (
                <UnsavedChangesBar
                    canSave={
                        problems.length === 0 && (nameProblem === null || typedName === base.name)
                    }
                    error={failure}
                    message={m.common_unsaved_changes()}
                    pending={save.isPending}
                    onDiscard={() => {
                        save.reset()
                        setDraft(null)
                    }}
                    onSave={() => save.mutate(undefined)}
                />
            ) : null}
        </div>
    )
}

/** The value once it has stopped changing for a moment. */
function useSettled<T>(value: T, ms = 350): T {
    const [settled, setSettled] = useState(value)
    useEffect(() => {
        const timer = setTimeout(() => setSettled(value), ms)
        return () => clearTimeout(timer)
    }, [value, ms])
    return settled
}
