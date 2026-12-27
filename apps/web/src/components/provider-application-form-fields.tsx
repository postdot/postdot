import { Button } from '@postdot/ui/components/button'
import {
    Field,
    FieldContent,
    FieldError,
    FieldLabel,
    FieldTitle,
} from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { cn } from '@postdot/ui/lib/utils'
import { CheckIcon } from '@solar-icons/react/linear/check'
import type { Dispatch, KeyboardEvent, SetStateAction } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import type { ProviderApplicationFormState } from '@/components/provider-application-form'
import { isRtlDocument } from '@/lib/locale-direction'
import * as m from '@/paraglide/messages.js'
import type { ProviderDefinition } from '@/providers/contract'
import { installedProviders, providerRegistry } from '@/providers/registry'

/**
 * Every platform switch starts off, and a platform choice never inherits the switches
 * turned on for the platform chosen before it.
 */
export const applicationOptionDefaults = {
    quotePostsEnabled: false,
    meteredReadsEnabled: false,
    communityManagementEnabled: false,
    memberFeedReadEnabled: false,
} as const satisfies Partial<ProviderApplicationFormState>

/** Platforms that own an application form here, in the order Studio lists them. */
export function applicationPlatforms(): readonly ProviderDefinition[] {
    return installedProviders
        .map(provider => providerRegistry.get(provider.id)!)
        .filter(provider => provider.applicationProvider !== undefined && provider.application)
}

function applicationLabel(providerId: string) {
    return providerRegistry.get(providerId)?.application?.label() ?? providerId
}

/** The platform's own mark, or Studio's neutral fallback when it has none. */
export function ApplicationPlatformMark({
    providerId,
    size = 'md',
}: {
    readonly providerId: string
    readonly size?: 'sm' | 'md' | 'lg'
}) {
    return (
        <ChannelAvatar
            channel={{
                id: `application-platform:${providerId}`,
                name: applicationLabel(providerId),
                profileId: providerId,
                imageUrl: null,
            }}
            size={size}
        />
    )
}

/**
 * One platform of the picker. Selecting never advances the wizard on its own: the
 * operator sees the state change, then chooses to continue.
 */
export function ApplicationPlatformCard({
    provider,
    selected,
    tabIndex,
    onSelect,
    onNavigate,
}: {
    readonly provider: ProviderDefinition
    readonly selected: boolean
    readonly tabIndex: number
    readonly onSelect: () => void
    readonly onNavigate: (event: KeyboardEvent<HTMLButtonElement>) => void
}) {
    const label = provider.application!.label()
    return (
        <button
            id={`application-platform-${provider.id}`}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            aria-describedby={`application-platform-${provider.id}-description`}
            data-selected={selected ? 'true' : undefined}
            tabIndex={tabIndex}
            onClick={onSelect}
            onKeyDown={onNavigate}
            className={cn(
                'flex min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2.5 text-start transition-[background-color,border-color] duration-(--duration-fast) ease-(--ease-standard) outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                selected
                    ? 'border-primary bg-surface-selected'
                    : 'border-border bg-surface-raised hover:bg-surface-hover'
            )}>
            <ApplicationPlatformMark providerId={provider.applicationProvider ?? provider.id} />
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{label}</span>
                <span
                    id={`application-platform-${provider.id}-description`}
                    className="line-clamp-2 text-xs text-muted-foreground">
                    {provider.application!.subtitle()}
                </span>
            </span>
            {selected ? (
                <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
            ) : null}
        </button>
    )
}

/**
 * The first step: one card per platform. Arrow keys walk the group and select as
 * they move, which is the expected behaviour of a radio group.
 */
export function ApplicationPlatformPicker({
    providerId,
    onSelect,
}: {
    readonly providerId: string
    readonly onSelect: (provider: ProviderDefinition) => void
}) {
    const providers = applicationPlatforms()
    const selectedId =
        providers.find(provider => provider.applicationProvider === providerId)?.id ??
        providers[0]?.id

    function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
        const last = providers.length - 1
        const rtl = isRtlDocument()
        const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight'
        const prevKey = rtl ? 'ArrowRight' : 'ArrowLeft'
        const next =
            event.key === nextKey || event.key === 'ArrowDown'
                ? index === last
                    ? 0
                    : index + 1
                : event.key === prevKey || event.key === 'ArrowUp'
                  ? index === 0
                      ? last
                      : index - 1
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? last
                      : null
        if (next === null) return
        const provider = providers[next]
        if (provider === undefined) return
        event.preventDefault()
        onSelect(provider)
        document.getElementById(`application-platform-${provider.id}`)?.focus()
    }

    return (
        <div
            className="grid gap-2 sm:grid-cols-2"
            role="radiogroup"
            aria-label={m.provider_apps_step_platform()}>
            {providers.map((provider, index) => (
                <ApplicationPlatformCard
                    key={provider.id}
                    provider={provider}
                    selected={provider.id === selectedId}
                    tabIndex={provider.id === selectedId ? 0 : -1}
                    onSelect={() => onSelect(provider)}
                    onNavigate={event => navigate(event, index)}
                />
            ))}
        </div>
    )
}

/** The chosen platform, at the head of the credentials step. */
export function ApplicationPlatformPill({
    providerId,
    onChange,
    disabled,
}: {
    readonly providerId: string
    readonly onChange: () => void
    readonly disabled: boolean
}) {
    return (
        <div className="flex min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface-raised px-2.5 py-2">
            <ApplicationPlatformMark providerId={providerId} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {applicationLabel(providerId)}
            </span>
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onChange}>
                {m.provider_apps_change_platform()}
            </Button>
        </div>
    )
}

/** The platform an existing application belongs to, shown read-only while editing. */
export function ApplicationPlatformBadge({ providerId }: { readonly providerId: string }) {
    return (
        <div className="flex min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface-raised px-2.5 py-2">
            <ApplicationPlatformMark providerId={providerId} size="sm" />
            <span className="block min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">
                    {m.provider_apps_step_platform()}
                </span>
                <span className="block truncate text-sm font-medium">
                    {applicationLabel(providerId)}
                </span>
            </span>
        </div>
    )
}

/**
 * The name and the platform's own credentials. The setup guide link and any
 * platform wording live with the platform, so this stays a neutral frame.
 */
export function ApplicationCredentialFields({
    editingId,
    form,
    onFormChange,
    preserveSecret,
    callbacks,
    invalidName,
}: {
    readonly editingId: string | null
    readonly form: ProviderApplicationFormState
    readonly onFormChange: Dispatch<SetStateAction<ProviderApplicationFormState>>
    readonly preserveSecret: boolean
    readonly callbacks: Readonly<Record<string, string>>
    readonly invalidName: boolean
}) {
    const application = providerRegistry.get(form.providerId)?.application
    return (
        <>
            <Field className="gap-1.5" data-invalid={invalidName}>
                <FieldLabel htmlFor="provider-application-name">
                    {m.provider_apps_name()}
                </FieldLabel>
                <Input
                    id="provider-application-name"
                    aria-invalid={invalidName}
                    value={form.name}
                    onChange={event =>
                        onFormChange(current => ({
                            ...current,
                            name: event.target.value,
                        }))
                    }
                    placeholder={m.provider_apps_name_placeholder()}
                />
                {invalidName ? <FieldError>{m.provider_apps_name_required()}</FieldError> : null}
            </Field>

            {application ? (
                <application.Fields
                    form={form}
                    onFormChange={onFormChange}
                    editingId={editingId}
                    preserveSecret={preserveSecret}
                    callbacks={callbacks}
                />
            ) : null}

            {application?.Guide ? <application.Guide /> : null}
        </>
    )
}

/** Platform-specific switches. A platform without any leaves this empty. */
export function ApplicationOptionFields({
    editingId,
    form,
    onFormChange,
    preserveSecret,
    callbacks,
}: {
    readonly editingId: string | null
    readonly form: ProviderApplicationFormState
    readonly onFormChange: Dispatch<SetStateAction<ProviderApplicationFormState>>
    readonly preserveSecret: boolean
    readonly callbacks: Readonly<Record<string, string>>
}) {
    const application = providerRegistry.get(form.providerId)?.application
    if (application?.Options === undefined) return null
    return (
        <application.Options
            form={form}
            onFormChange={onFormChange}
            editingId={editingId}
            preserveSecret={preserveSecret}
            callbacks={callbacks}
        />
    )
}

/** Whether new connections pick this application without asking. */
export function ApplicationDefaultField({
    form,
    onFormChange,
    disabled,
}: {
    readonly form: ProviderApplicationFormState
    readonly onFormChange: Dispatch<SetStateAction<ProviderApplicationFormState>>
    readonly disabled: boolean
}) {
    return (
        <Field orientation="horizontal" className="items-start">
            <Switch
                id="provider-application-default"
                checked={form.isDefault}
                onCheckedChange={checked =>
                    onFormChange(current => ({
                        ...current,
                        isDefault: checked,
                    }))
                }
                disabled={disabled}
            />
            <FieldContent>
                <FieldLabel htmlFor="provider-application-default">
                    <FieldTitle>{m.provider_apps_default()}</FieldTitle>
                </FieldLabel>
            </FieldContent>
        </Field>
    )
}

/** Choosing a platform starts its credentials from that platform's own defaults. */
export function selectApplicationPlatform(
    onFormChange: Dispatch<SetStateAction<ProviderApplicationFormState>>,
    provider: ProviderDefinition
) {
    const providerId = provider.applicationProvider
    if (providerId === undefined || provider.application === undefined) return
    onFormChange(current =>
        current.providerId === providerId
            ? current
            : {
                  ...current,
                  providerId,
                  // Nothing carries over from the platform chosen before: no credential
                  // and no switch.
                  clientId: '',
                  clientMetadataUrl: '',
                  handleResolver: '',
                  oauthMode: 'web',
                  clientSecret: '',
                  ...applicationOptionDefaults,
                  ...provider.application?.defaults,
              }
    )
}
