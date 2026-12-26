import {
    builtInChannelProfileTemplatePrefix,
    channelProfileTemplates,
    profileForTemplate,
    manualBuilderStarter,
    templatesFromPresets,
} from '@postdot/core/channel-rules'
import { foldSearchText } from '@postdot/core/settings-search'
import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { AddIcon } from '@solar-icons/react/linear/add'
import { CodeFileIcon } from '@solar-icons/react/linear/code-file'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'

import { ChannelContentBuilder } from '@/components/channel-content-builder'
import { ChoiceButton } from '@/components/choice-button'
import { ChannelAvatar } from '@/components/identity-visuals'
import {
    api,
    type ChannelCreationOutcome,
    type ChannelCreationProfile,
    type CustomChannelProfileInput,
    type ProfileDefinitionIssue,
    type RuntimeChannelProfile,
} from '@/lib/api'
import {
    channelNameExists,
    suggestChannelName,
    type ChannelIdentityPeer,
} from '@/lib/channel-identity'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { profileIssueMessage } from '@/lib/profile-validation-feedback'
import * as m from '@/paraglide/messages.js'
import { installedProviders, providerRegistry, type BuiltInProviderId } from '@/providers/registry'

type ProfileChoice = 'manual-message' | BuiltInProviderId | 'custom'
type ExecutionMode = 'automatic' | 'manual'

export function ChannelCreationDialog({
    onCreate,
    onOpenChange,
    projectId,
    pending,
    channels = [],
    compact = false,
    defaultOpen = false,
    targetLabel,
}: {
    readonly projectId: string
    /** Where the new channel will land, named in the dialog header. */
    readonly targetLabel?: string
    readonly onCreate: (
        name: string,
        profile: ChannelCreationProfile,
        executionMode?: ExecutionMode
    ) => Promise<ChannelCreationOutcome>
    /** Hosts that mount this dialog opened (defaultOpen) unmount it on close. */
    readonly onOpenChange?: (open: boolean) => void
    readonly pending: boolean
    readonly channels?: readonly ChannelIdentityPeer[]
    readonly compact?: boolean
    readonly defaultOpen?: boolean
}) {
    useLanguage()
    const presetsQuery = useQuery({
        queryKey: ['channel-profile-presets'],
        queryFn: () => api.listChannelProfilePresets(),
        staleTime: Number.POSITIVE_INFINITY,
        retry: 1,
    })
    const templates = useMemo(() => {
        const presets = presetsQuery.data?.presets
        return [
            ...channelProfileTemplates,
            ...(presets === undefined ? [] : templatesFromPresets(presets)),
        ]
    }, [presetsQuery.data?.presets])
    const templateItems = useMemo(
        () =>
            Object.fromEntries(
                templates.map(template => [template.id, templateLabel(template.id)])
            ),
        [templates]
    )
    const [open, setOpen] = useState(defaultOpen)
    const [step, setStep] = useState<'identity' | 'rules'>('identity')
    const [name, setName] = useState('')
    const [nameEdited, setNameEdited] = useState(false)
    const [choice, setChoice] = useState<ProfileChoice | null>(null)
    const [platformSearch, setPlatformSearch] = useState('')
    const [executionMode, setExecutionMode] = useState<ExecutionMode>('automatic')
    const [templateId, setTemplateId] = useState(channelProfileTemplates[0]?.id ?? '')
    const [profileText, setProfileText] = useState('')
    const [builderValid, setBuilderValid] = useState(true)
    const [validationError, setValidationError] = useState<string | null>(null)
    const [definitionIssues, setDefinitionIssues] = useState<readonly ProfileDefinitionIssue[]>([])
    const [definitionIssueCount, setDefinitionIssueCount] = useState(0)

    function reset() {
        setStep('identity')
        setName('')
        setNameEdited(false)
        setChoice(null)
        setPlatformSearch('')
        setExecutionMode('automatic')
        setTemplateId(channelProfileTemplates[0]?.id ?? '')
        setProfileText('')
        setBuilderValid(true)
        setValidationError(null)
        setDefinitionIssues([])
        setDefinitionIssueCount(0)
    }

    function selectCustomTemplate(value: string | null) {
        if (value === null) return
        setTemplateId(value)
        const profile = profileForTemplate(value, templates)
        if (profile !== undefined) setProfileText(creationTextForTemplate(profile))
        setValidationError(null)
        setDefinitionIssues([])
        setDefinitionIssueCount(0)
    }

    function selectProfile(nextChoice: ProfileChoice, fallbackName?: string) {
        if (nextChoice !== choice) {
            setValidationError(null)
            setDefinitionIssues([])
            setDefinitionIssueCount(0)
        }
        if (nextChoice !== choice) {
            setProfileText('')
            setBuilderValid(true)
        }
        setChoice(nextChoice)
        // The manual name starts empty; its suggestion is only a placeholder,
        // so typing never appends to a prefilled value. When picking the manual
        // fallback after an unmatched platform search, carry the searched name
        // forward unless the person already typed a custom name.
        if (nextChoice === 'manual-message' && !nameEdited) {
            setName(fallbackName?.trim() ?? '')
        } else if (!nameEdited) {
            setName(suggestedName(nextChoice))
        }
        if (nextChoice === 'custom' && (profileText === '' || nextChoice !== choice)) {
            const profile = profileForTemplate(templateId, templates)
            if (profile !== undefined) setProfileText(creationTextForTemplate(profile))
        }
    }

    async function submit() {
        if (choice === null) return
        if ((choice === 'custom' || choice === 'manual-message') && !builderValid) return
        const trimmedName = name.trim()
        if (trimmedName === '') {
            setValidationError(m.channel_name_required())
            return
        }

        if (
            channelNameExists(
                trimmedName,
                channels.map(channel => channel.name)
            )
        ) {
            setValidationError(m.channel_name_exists())
            return
        }

        let profile: ChannelCreationProfile = choice === 'custom' ? 'manual-message' : choice
        if (choice === 'custom' || choice === 'manual-message') {
            try {
                const starter =
                    choice === 'manual-message' && profileText === ''
                        ? manualBuilderStarter(presetsQuery.data?.presets ?? [])
                        : undefined
                if (choice === 'manual-message' && profileText === '' && !starter) {
                    setValidationError(m.builder_defaults_failed())
                    void presetsQuery.refetch()
                    return
                }
                const parsed: unknown = JSON.parse(
                    starter ? creationTextForTemplate(starter) : profileText
                )
                if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    setValidationError(m.channel_custom_profile_object())
                    return
                }
                profile = parsed as CustomChannelProfileInput
            } catch {
                setValidationError(m.channel_custom_profile_invalid())
                return
            }
        }

        setValidationError(null)
        setDefinitionIssues([])
        setDefinitionIssueCount(0)
        // GH #146: a platform keeps its rules whether Postdot posts or the person does.
        const outcome = await onCreate(
            trimmedName,
            profile,
            platformChoice(choice) ? executionMode : undefined
        )
        if (outcome.created) {
            reset()
            setOpen(false)
            onOpenChange?.(false)
        } else if (outcome.profileIssues.length > 0) {
            setDefinitionIssues(outcome.profileIssues)
            setDefinitionIssueCount(outcome.profileIssueCount)
        }
    }

    const profileChoices: readonly { value: ProfileChoice; label: string }[] = [
        ...installedProviders.map(provider => ({
            value: provider.id,
            label: provider.profileLabel(),
        })),
        { value: 'manual-message', label: m.channel_manual_profile() },
        { value: 'custom', label: m.channel_custom_profile() },
    ]
    const visibleProfileChoices = useMemo(() => {
        const query = foldSearchText(platformSearch.trim())
        if (query === '') return profileChoices
        return profileChoices.filter(
            profile =>
                foldSearchText(profile.label).includes(query) ||
                foldSearchText(profile.value).includes(query)
        )
    }, [platformSearch, profileChoices])

    function suggestedName(profile: ProfileChoice) {
        if (profile === 'custom') return ''
        const label =
            profile === 'manual-message'
                ? m.channel_default_manual_name()
                : (providerRegistry.get(profile)?.suggestedName ?? profile)
        return suggestChannelName(
            label,
            channels.map(channel => channel.name),
            channels.filter(channel => channel.profileId === profile).length
        )
    }

    function openDialog() {
        reset()
        setOpen(true)
        onOpenChange?.(true)
    }

    function closeDialog() {
        reset()
        setOpen(false)
        onOpenChange?.(false)
    }

    function configureManualContent() {
        if (profileText === '') {
            const starter = manualBuilderStarter(presetsQuery.data?.presets ?? [])
            if (!starter) {
                setValidationError(m.builder_defaults_failed())
                void presetsQuery.refetch()
                return
            }
            setProfileText(creationTextForTemplate(starter))
        }
        setStep('rules')
    }

    return (
        <>
            {compact ? (
                // P2: in the composer, creating a channel is the last, quiet item of the
                // channel list, never a "+" that reads as "add a channel to this post".
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-9 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
                    onClick={openDialog}>
                    <AddIcon aria-hidden="true" className="size-3.5" />
                    {m.channel_new_ellipsis()}
                </Button>
            ) : (
                <Button type="button" onClick={openDialog}>
                    <AddIcon aria-hidden="true" />
                    {m.channel_add()}
                </Button>
            )}
            <Dialog
                open={open}
                onOpenChange={nextOpen => {
                    setOpen(nextOpen)
                    onOpenChange?.(nextOpen)
                    if (!nextOpen) reset()
                }}>
                <DialogContent
                    aria-describedby={undefined}
                    className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden"
                    size={step === 'rules' ? 'wide' : 'form'}>
                    <DialogHeader className="shrink-0">
                        <DialogTitle className="pe-6">
                            {step === 'rules'
                                ? m.builder_configure_channel()
                                : m.channel_create_title()}
                        </DialogTitle>
                        {targetLabel === undefined || targetLabel.trim() === '' ? null : (
                            <p className="text-sm text-muted-foreground">{targetLabel}</p>
                        )}
                    </DialogHeader>

                    <div
                        data-channel-dialog-body
                        className="grid min-h-0 gap-5 overflow-y-auto overscroll-contain pe-1 pb-4">
                        {step === 'identity' ? (
                            <>
                                <Field className="gap-1.5">
                                    <FieldLabel>{m.channel_profile()}</FieldLabel>
                                    <Input
                                        aria-label={m.search_placeholder()}
                                        onChange={event => setPlatformSearch(event.target.value)}
                                        placeholder={m.search_placeholder()}
                                        type="search"
                                        value={platformSearch}
                                    />
                                    {visibleProfileChoices.length === 0 ? (
                                        <div className="grid gap-2.5">
                                            <p className="text-sm text-muted-foreground">
                                                {m.channel_platform_search_manual_help({
                                                    query: platformSearch.trim(),
                                                })}
                                            </p>
                                            <div
                                                className="grid gap-2 sm:grid-cols-2"
                                                role="radiogroup"
                                                aria-label={m.channel_profile()}>
                                                <ProfileChoiceButton
                                                    label={m.channel_manual_profile()}
                                                    selected={choice === 'manual-message'}
                                                    value="manual-message"
                                                    onSelect={() =>
                                                        selectProfile(
                                                            'manual-message',
                                                            platformSearch
                                                        )
                                                    }
                                                />
                                            </div>
                                        </div>
                                    ) : (
                                        <div
                                            className="grid gap-2 sm:grid-cols-2"
                                            role="radiogroup"
                                            aria-label={m.channel_profile()}>
                                            {visibleProfileChoices.map(profile => (
                                                <ProfileChoiceButton
                                                    key={profile.value}
                                                    label={profile.label}
                                                    selected={choice === profile.value}
                                                    value={profile.value}
                                                    onSelect={() => selectProfile(profile.value)}
                                                />
                                            ))}
                                        </div>
                                    )}
                                </Field>

                                {choice === 'manual-message' ? (
                                    <p className="text-sm text-muted-foreground">
                                        {m.channel_manual_creation_help()}
                                    </p>
                                ) : platformChoice(choice) ? (
                                    <Field className="gap-1.5">
                                        <FieldLabel id="new-channel-publishing">
                                            {m.channel_publishing()}
                                        </FieldLabel>
                                        <div
                                            className="grid grid-cols-2 gap-2 sm:max-w-sm"
                                            role="radiogroup"
                                            aria-labelledby="new-channel-publishing">
                                            {(['automatic', 'manual'] as const).map(mode => (
                                                <ChoiceButton
                                                    key={mode}
                                                    label={
                                                        mode === 'automatic'
                                                            ? m.channel_publishing_automatic()
                                                            : m.channel_publishing_by_hand()
                                                    }
                                                    selected={executionMode === mode}
                                                    onSelect={() => setExecutionMode(mode)}
                                                />
                                            ))}
                                        </div>
                                        {executionMode === 'automatic' ? (
                                            <PlatformReadiness profile={choice} />
                                        ) : (
                                            <p className="text-sm text-muted-foreground">
                                                {m.channel_by_hand_platform_help({
                                                    platform:
                                                        providerRegistry.get(choice)?.name ??
                                                        choice,
                                                })}
                                            </p>
                                        )}
                                    </Field>
                                ) : null}
                                <Field className="gap-1.5">
                                    <FieldLabel htmlFor="new-channel-name">
                                        {m.channel_name()}
                                    </FieldLabel>
                                    <Input
                                        id="new-channel-name"
                                        value={name}
                                        onChange={event => {
                                            setName(event.target.value)
                                            setNameEdited(true)
                                            setValidationError(null)
                                            setDefinitionIssues([])
                                            setDefinitionIssueCount(0)
                                        }}
                                        placeholder={
                                            choice === 'manual-message'
                                                ? suggestedName('manual-message')
                                                : m.channel_name_placeholder()
                                        }
                                    />
                                </Field>
                            </>
                        ) : null}
                        {step === 'rules' ? (
                            <div className="grid gap-5">
                                {choice === 'custom' ? (
                                    <Field className="gap-1.5">
                                        <FieldLabel htmlFor="new-channel-template">
                                            {m.channel_starter_template()}
                                        </FieldLabel>
                                        <Select
                                            items={templateItems}
                                            value={templateId}
                                            onValueChange={selectCustomTemplate}>
                                            <SelectTrigger id="new-channel-template">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent align="start">
                                                {templates.map(template => (
                                                    <SelectItem
                                                        key={template.id}
                                                        value={template.id}>
                                                        {templateLabel(template.id)}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <FieldDescription>
                                            {templateDescription(templateId)}
                                        </FieldDescription>
                                    </Field>
                                ) : null}
                                <ChannelContentBuilder
                                    projectId={projectId}
                                    key={`${choice}:${templateId}`}
                                    value={profileText}
                                    disabled={pending}
                                    onValidityChange={setBuilderValid}
                                    onChange={value => {
                                        setProfileText(value)
                                        setValidationError(null)
                                        setDefinitionIssues([])
                                        setDefinitionIssueCount(0)
                                    }}
                                />
                            </div>
                        ) : null}

                        {validationError ? (
                            <p role="alert" className="text-sm text-destructive-foreground">
                                {validationError}
                            </p>
                        ) : null}

                        {definitionIssues.length > 0 ? (
                            <Alert variant="destructive">
                                <AlertTitle>{m.profile_definition_invalid()}</AlertTitle>
                                <AlertDescription>
                                    <ul className="space-y-2">
                                        {definitionIssues.map((issue, index) => (
                                            <li key={`${issue.path}:${issue.code}:${index}`}>
                                                <span>{profileIssueMessage(issue.code)}</span>
                                            </li>
                                        ))}
                                    </ul>
                                    {definitionIssueCount > definitionIssues.length ? (
                                        <p className="mt-2">
                                            {m.profile_issue_more({
                                                count: formatMessageNumber(
                                                    definitionIssueCount - definitionIssues.length
                                                ),
                                            })}
                                        </p>
                                    ) : null}
                                </AlertDescription>
                            </Alert>
                        ) : null}
                    </div>

                    <DialogFooter className="shrink-0">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={closeDialog}
                            disabled={pending}>
                            {m.common_cancel()}
                        </Button>
                        {step === 'identity' && choice === 'manual-message' ? (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={pending || presetsQuery.isPending}
                                onClick={configureManualContent}>
                                {m.builder_configure_channel()}
                            </Button>
                        ) : null}
                        {step === 'rules' ? (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={pending}
                                onClick={() => setStep('identity')}>
                                {m.builder_back()}
                            </Button>
                        ) : null}
                        <Button
                            type="button"
                            onClick={() => {
                                if (step === 'identity' && choice === 'custom') {
                                    if (!name.trim()) {
                                        setValidationError(m.channel_name_required())
                                        return
                                    }
                                    if (
                                        channelNameExists(
                                            name.trim(),
                                            channels.map(channel => channel.name)
                                        )
                                    ) {
                                        setValidationError(m.channel_name_exists())
                                        return
                                    }
                                    setValidationError(null)
                                    setStep('rules')
                                } else void submit()
                            }}
                            disabled={
                                pending ||
                                choice === null ||
                                (step === 'rules' && !builderValid) ||
                                (step === 'identity' &&
                                    choice === 'manual-message' &&
                                    presetsQuery.isPending)
                            }>
                            <CodeFileIcon aria-hidden="true" />
                            {step === 'identity' && choice === 'custom'
                                ? m.builder_configure_channel()
                                : m.channel_create_button()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}

function ProfileChoiceButton({
    label,
    selected,
    value,
    onSelect,
}: {
    readonly label: string
    readonly selected: boolean
    readonly value: ProfileChoice
    readonly onSelect: () => void
}) {
    return (
        <ChoiceButton
            label={label}
            selected={selected}
            onSelect={onSelect}
            mark={
                <ChannelAvatar
                    channel={{ id: `profile:${value}`, name: label, profileId: value }}
                    size="sm"
                />
            }
        />
    )
}

function platformChoice(choice: ProfileChoice | null): choice is BuiltInProviderId {
    return choice !== null && choice !== 'manual-message' && choice !== 'custom'
}

/**
 * Fingerprints are derived on the server when the channel is created, so the
 * editable starter omits them while keeping the declared identity, origin and
 * version the operator owns.
 */
function creationTextForTemplate(profile: RuntimeChannelProfile): string {
    const { profileHash: _profileHash, schemaHash: _schemaHash, ...authored } = profile
    return JSON.stringify(authored, null, 2)
}

function templateLabel(templateId: string) {
    if (templateId === 'custom-manual') return m.channel_template_custom_manual_label()
    if (templateId === 'custom-webhook') return m.channel_template_custom_webhook_label()
    if (templateId.startsWith(builtInChannelProfileTemplatePrefix)) {
        const profileId = templateId.slice(builtInChannelProfileTemplatePrefix.length)
        return providerRegistry.get(profileId)?.profileLabel() ?? templateId
    }
    return templateId
}

function templateDescription(templateId: string) {
    if (templateId === 'custom-manual') return m.channel_template_custom_manual_description()
    if (templateId === 'custom-webhook') return m.channel_template_custom_webhook_description()
    if (templateId.startsWith(builtInChannelProfileTemplatePrefix))
        return m.channel_custom_profile_starter_description()
    return m.channel_custom_profile_fallback()
}

/**
 * Audit F2: say before creation, in plain words, whether the platform can connect yet.
 * Only installation administrators can read platform setup; others get the general rule.
 */
function PlatformReadiness({ profile }: { readonly profile: string }) {
    const { isInstanceAdmin } = useDashboardGlobal()
    const definition = providerRegistry.get(profile)
    const platform = definition?.profileLabel() ?? profile
    const applicationProvider = definition?.applicationProvider
    const applications = useQuery({
        enabled: isInstanceAdmin && applicationProvider !== undefined,
        queryFn: () => api.listProviderApplications(),
        queryKey: ['provider-applications'],
        staleTime: 30_000,
        retry: 1,
    })
    if (applicationProvider === undefined) {
        return (
            <p className="text-sm text-muted-foreground">{m.channel_provider_connection_help()}</p>
        )
    }
    const ready = applications.data?.applications.some(
        application =>
            application.providerId === applicationProvider && application.state === 'active'
    )
    if (isInstanceAdmin && applications.isError) {
        return (
            <p className="text-sm text-state-attention">
                {m.channel_platform_setup_unavailable()}{' '}
                <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    search={{ projectId: undefined, workspaceId: undefined }}
                    to="/dashboard/settings/diagnostics">
                    {m.diagnostics_title()}
                </Link>
            </p>
        )
    }
    // A person who cannot set the platform up is told who can, in the same words
    // the channel row uses once the channel exists (SPEC-010 JRN-03).
    if (!isInstanceAdmin || applications.data === undefined) {
        return (
            <p className="text-sm text-muted-foreground" data-platform-setup-missing="true">
                {m.channel_setup_waiting({ platform })}
            </p>
        )
    }
    if (ready) {
        return (
            <p className="text-sm text-muted-foreground">{m.channel_provider_connection_help()}</p>
        )
    }
    return (
        <p className="text-sm text-state-attention" data-platform-setup-missing="true">
            {m.channel_platform_setup_missing({ platform })}{' '}
            <Link
                className="font-medium text-primary underline-offset-4 hover:underline"
                search={{ projectId: undefined, workspaceId: undefined }}
                to="/dashboard/settings/provider-applications">
                {m.channel_setup_platform({ platform })}
            </Link>
        </p>
    )
}
