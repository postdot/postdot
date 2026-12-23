import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Badge } from '@postdot/ui/components/badge'
import { Button } from '@postdot/ui/components/button'
import {
    Combobox,
    ComboboxEmpty,
    ComboboxInput,
    ComboboxItem,
    ComboboxItemIndicator,
    ComboboxLabel,
    ComboboxList,
    ComboboxPopup,
    ComboboxPortal,
    ComboboxPositioner,
    ComboboxTrigger,
    ComboboxValue,
} from '@postdot/ui/components/combobox'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { toast } from '@postdot/ui/components/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { AddIcon } from '@solar-icons/react/linear/add'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CalendarIcon } from '@solar-icons/react/linear/calendar'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { KeyMinimalisticIcon } from '@solar-icons/react/linear/key-minimalistic'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useEffect, useMemo, useState, type FormEvent } from 'react'

import { useAgentConnect } from '@/components/agent-connect'
import { EmptyState } from '@/components/empty-state'
import { ScrollRegion } from '@/components/scroll-region'
import { CopyButton, SecretBox } from '@/components/secret-box'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
} from '@/components/settings-layout'
import {
    ApiKeyActionAccessFieldset,
    capabilityLabel,
    type ActionScope,
    type KeyScope,
} from '@/components/user-api-keys-actions'
import {
    api,
    formatApiError,
    type OAuthGrant,
    type Project,
    type UserApiKey,
    type UserApiKeyCapability,
} from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatDateTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const keyExpirationDays = [30, 90, 180, 365] as const
const millisecondsPerDay = 24 * 60 * 60 * 1_000

function ChipWithTip({ label, tip }: { readonly label: string; readonly tip?: string }) {
    const badge = (
        <Badge variant="secondary" className="max-w-full">
            <span className="truncate">{label}</span>
        </Badge>
    )
    if (tip === undefined) return badge
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <button
                        type="button"
                        aria-label={`${label}. ${tip}`}
                        className="min-w-0 cursor-help rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50">
                        {badge}
                    </button>
                }
            />
            <TooltipContent className="max-w-72 whitespace-normal">{tip}</TooltipContent>
        </Tooltip>
    )
}

function MetaFactWithTip({ label, tip }: { readonly label: string; readonly tip?: string }) {
    if (tip === undefined) {
        return <span className="text-xs text-muted-foreground">{label}</span>
    }
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <button
                        type="button"
                        aria-label={`${label}. ${tip}`}
                        className="min-w-0 cursor-help rounded-sm text-xs text-muted-foreground underline decoration-border decoration-dashed underline-offset-3 transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
                        {label}
                    </button>
                }
            />
            <TooltipContent className="max-w-72 whitespace-normal">{tip}</TooltipContent>
        </Tooltip>
    )
}

/**
 * The scannable facts under a key name: calm inline scope/actions metadata
 * (with tooltip for full lists) alongside expiry and last use on one compact
 * line so each key reads as a cohesive two-line object without badge soup.
 */
export function ApiKeyDetails({
    apiKey,
    locale,
    projectNames,
}: {
    readonly apiKey: UserApiKey
    readonly locale: string
    readonly projectNames: ReadonlyMap<string, string>
}) {
    const scopeFact =
        apiKey.projectAccess === 'all' ? (
            <MetaFactWithTip label={m.api_keys_scope_all()} />
        ) : (
            <MetaFactWithTip
                label={m.api_keys_scope_selected_chip({
                    count: apiKey.projectAccess.length,
                })}
                tip={m.api_keys_scope_selected({
                    count: apiKey.projectAccess.length,
                    projects: apiKey.projectAccess.map(id => projectNames.get(id) ?? id).join(', '),
                })}
            />
        )
    const actionsFact =
        apiKey.actionAccess === 'all' ? (
            <MetaFactWithTip label={m.api_keys_capability_all_chip()} />
        ) : (
            <MetaFactWithTip
                label={m.api_keys_capability_limited_chip({
                    count: apiKey.actionAccess.length,
                })}
                tip={m.api_keys_action_access_summary({
                    actions: apiKey.actionAccess.map(capabilityLabel).join(', '),
                })}
            />
        )
    return (
        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex flex-wrap items-center gap-x-2">
                {scopeFact}
                <span aria-hidden="true" className="text-border">
                    /
                </span>
                {actionsFact}
            </span>
            <span className="inline-flex items-center gap-1">
                <CalendarIcon aria-hidden="true" className="size-3.5 shrink-0" />
                {apiKey.expiresAt === null
                    ? m.common_never_expires()
                    : m.common_expires_on({
                          date: formatDateTime(apiKey.expiresAt, 'UTC', locale),
                      })}
            </span>
            <span className="inline-flex items-center gap-1">
                <ClockCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
                {apiKey.lastUsedAt === null
                    ? m.api_keys_never_used()
                    : m.api_keys_last_used({
                          date: formatDateTime(apiKey.lastUsedAt, 'UTC', locale),
                      })}
                {apiKey.lastClient !== null ? <span>{apiKey.lastClient}</span> : null}
            </span>
        </span>
    )
}

/** The same calm facts for a connected agent row. */
export function GrantDetails({
    grant,
    locale,
    projectNames,
}: {
    readonly grant: OAuthGrant
    readonly locale: string
    readonly projectNames: ReadonlyMap<string, string>
}) {
    return (
        <span className="grid gap-1">
            <span className="flex flex-wrap items-center gap-1.5">
                <ChipWithTip
                    label={m.api_keys_scope_selected_chip({
                        count: grant.projectIds.length,
                    })}
                    tip={grant.projectIds.map(id => projectNames.get(id) ?? id).join(', ')}
                />
                <ChipWithTip
                    label={m.api_keys_capability_limited_chip({
                        count: grant.capabilities.length,
                    })}
                    tip={grant.capabilities
                        .map(capability => capabilityLabel(capability as UserApiKeyCapability))
                        .join(', ')}
                />
            </span>
            <span className="inline-flex items-center gap-1">
                <ClockCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
                {grant.lastUsedAt === null
                    ? m.api_keys_never_used()
                    : m.api_keys_last_used({
                          date: formatDateTime(grant.lastUsedAt, 'UTC', locale),
                      })}
                {grant.lastClient !== null ? <span>{grant.lastClient}</span> : null}
            </span>
        </span>
    )
}

export function UserApiKeysPage() {
    const { locale } = useLanguage()
    const { cancelError, cancelPendingConnection, openAgentConnect, pendingConnection } =
        useAgentConnect()
    const { projects, isInstanceAdmin } = useDashboardGlobal()
    const [reloadVersion, setReloadVersion] = useState(0)
    const [keys, setKeys] = useState<UserApiKey[] | null>(null)
    const [name, setName] = useState('')
    const [scope, setScope] = useState<KeyScope>('all')
    const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([])
    const [actionScope, setActionScope] = useState<ActionScope>('all')
    const [selectedCapabilities, setSelectedCapabilities] = useState<UserApiKeyCapability[]>([])
    const [expirationDays, setExpirationDays] = useState('180')
    const [createdKey, setCreatedKey] = useState<{ name: string; token: string } | null>(null)
    const [keyToRevoke, setKeyToRevoke] = useState<UserApiKey | null>(null)
    const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
    const [cancellingConnection, setCancellingConnection] = useState(false)
    const [grants, setGrants] = useState<readonly OAuthGrant[] | null>(null)
    const [agentToRevoke, setAgentToRevoke] = useState<OAuthGrant | null>(null)
    const [keyToEditActions, setKeyToEditActions] = useState<UserApiKey | null>(null)
    const [createOpen, setCreateOpen] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const projectNames = useMemo(
        () => new Map(projects.map(project => [project.id, project.name])),
        [projects]
    )
    const selectedProjects = useMemo(
        () => projects.filter(project => selectedProjectIds.includes(project.id)),
        [projects, selectedProjectIds]
    )

    useEffect(() => {
        let cancelled = false
        setKeys(null)
        setError(null)
        void api
            .listUserApiKeys()
            .then(response => {
                if (!cancelled) setKeys(response.keys)
            })
            .catch(caughtError => {
                if (!cancelled) setError(formatApiError(caughtError))
            })
        return () => {
            cancelled = true
        }
    }, [reloadVersion])

    // The shown-once key lives only in memory: leaving or reloading the page
    // (including a back-forward-cache restore) drops it for good.
    useEffect(() => {
        if (createdKey === null) return
        const clear = () => setCreatedKey(null)
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) clear()
        }
        window.addEventListener('pagehide', clear)
        window.addEventListener('pageshow', onPageShow)
        return () => {
            window.removeEventListener('pagehide', clear)
            window.removeEventListener('pageshow', onPageShow)
        }
        // Re-subscribe only when the banner appears or goes away.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [createdKey !== null])

    useEffect(() => {
        let cancelled = false
        void api
            .listOAuthGrants()
            .then(response => {
                if (!cancelled) setGrants(response.grants)
            })
            .catch(() => {
                // The section stays hidden when grants cannot be read; keys above still work.
                if (!cancelled) setGrants([])
            })
        return () => {
            cancelled = true
        }
    }, [reloadVersion])

    function resetCreateForm() {
        setName('')
        setScope('all')
        setSelectedProjectIds([])
        setActionScope('all')
        setSelectedCapabilities([])
        setExpirationDays('180')
    }

    async function handleCreate(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (
            (scope === 'selected' && selectedProjectIds.length === 0) ||
            (actionScope === 'selected' && selectedCapabilities.length === 0)
        ) {
            return
        }

        await runAction(async () => {
            const normalizedName = name.trim()
            const response = await api.createUserApiKey(
                normalizedName || undefined,
                scope === 'all' ? null : selectedProjectIds,
                Date.now() + Number(expirationDays) * millisecondsPerDay,
                actionScope === 'all' ? null : selectedCapabilities
            )
            setCreatedKey({ name: response.key.name, token: response.token })
            setKeys(current => (current === null ? current : [response.key, ...current]))
            setCreateOpen(false)
            resetCreateForm()
        })
    }

    async function handleRevokeAgent() {
        if (agentToRevoke === null) return
        const grantId = agentToRevoke.id
        await runAction(async () => {
            await api.revokeOAuthGrant(grantId)
            setGrants(current => current?.filter(grant => grant.id !== grantId) ?? null)
            setAgentToRevoke(null)
        })
    }

    async function handleRevoke() {
        if (keyToRevoke === null) return
        const keyId = keyToRevoke.id
        await runAction(async () => {
            await api.revokeUserApiKey(keyId)
            setKeys(current => current?.filter(key => key.id !== keyId) ?? null)
            setKeyToRevoke(null)
        })
    }

    function beginEditActions(key: UserApiKey) {
        setError(null)
        setKeyToEditActions(key)
        setActionScope(key.actionAccess === 'all' ? 'all' : 'selected')
        setSelectedCapabilities(key.actionAccess === 'all' ? [] : [...key.actionAccess])
    }

    async function handleUpdateActions(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (
            keyToEditActions === null ||
            (actionScope === 'selected' && selectedCapabilities.length === 0)
        ) {
            return
        }

        const keyId = keyToEditActions.id
        await runAction(async () => {
            const response = await api.updateUserApiKey(keyId, {
                actionAccess: actionScope === 'all' ? null : selectedCapabilities,
            })
            setKeys(current => current?.map(key => (key.id === keyId ? response.key : key)) ?? null)
            setKeyToEditActions(null)
        })
    }

    async function runAction(action: () => Promise<void>) {
        setError(null)
        setPending(true)
        try {
            await action()
        } catch (caughtError) {
            setError(formatApiError(caughtError))
        } finally {
            setPending(false)
        }
    }

    return (
        <>
            <SettingsPage
                action={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" variant="secondary" onClick={openAgentConnect}>
                            <BotIcon aria-hidden="true" />
                            {m.agent_connect_title()}
                        </Button>
                        <Button
                            type="button"
                            onClick={() => {
                                setError(null)
                                setCreateOpen(true)
                            }}>
                            <AddIcon aria-hidden="true" />
                            {m.api_keys_create()}
                        </Button>
                    </div>
                }
                title={m.api_keys_title()}>
                {error && !createOpen && keyToEditActions === null && keyToRevoke === null ? (
                    <SettingsErrorState
                        message={error}
                        onRetry={
                            keys === null
                                ? () => setReloadVersion(current => current + 1)
                                : undefined
                        }
                        retryLabel={m.common_retry()}
                        title={m.access_action_failed()}
                    />
                ) : null}

                {pendingConnection !== null ? (
                    <SettingsSection id="pending-agent-connection" title={m.agent_connect_title()}>
                        <SettingsCard>
                            <SettingsRow
                                icon={<BotIcon />}
                                title={pendingConnection.agent}
                                description={m.agent_connect_waiting_for({
                                    agent: pendingConnection.agent,
                                })}
                                control={
                                    <div className="flex items-center gap-2">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="secondary"
                                            onClick={openAgentConnect}>
                                            {m.common_continue()}
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => setCancelConfirmOpen(true)}>
                                            {m.agent_connect_cancel_connection()}
                                        </Button>
                                    </div>
                                }
                            />
                            {cancelError ? (
                                <p role="alert" className="px-4 pb-3 text-sm text-state-failed">
                                    {cancelError}
                                </p>
                            ) : null}
                        </SettingsCard>
                    </SettingsSection>
                ) : null}

                {createdKey ? (
                    <SettingsSection
                        id="api-key-created"
                        title={m.api_keys_created_for({ name: createdKey.name })}>
                        <SettingsCard>
                            <div className="space-y-3 p-4">
                                <SettingsStatusLine warning>
                                    {m.api_keys_show_once()}
                                </SettingsStatusLine>
                                <SecretBox>{createdKey.token}</SecretBox>
                                <div className="flex flex-wrap gap-2">
                                    <CopyButton
                                        copiedLabel={m.api_keys_copy_success()}
                                        failedLabel={m.api_keys_copy_unavailable()}
                                        label={m.api_keys_copy()}
                                        onCopied={() =>
                                            toast.add({
                                                id: 'api-key-copied',
                                                title: m.api_keys_copy_success(),
                                                type: 'success',
                                            })
                                        }
                                        size="sm"
                                        text={createdKey.token}
                                    />
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => setCreatedKey(null)}>
                                        {m.api_keys_done()}
                                    </Button>
                                </div>
                            </div>
                        </SettingsCard>
                    </SettingsSection>
                ) : null}

                {keys === null && !error ? (
                    <SettingsLoadingState label={m.api_keys_loading()} />
                ) : keys === null ? null : keys.length === 0 ? (
                    <EmptyState
                        description={m.api_keys_empty_description()}
                        illustration="access"
                        title={m.api_keys_empty()}
                    />
                ) : (
                    <SettingsCard className="p-1.5">
                        <ul aria-label={m.api_keys_title()} className="grid gap-1">
                            {keys.map(key => (
                                <li key={key.id}>
                                    <SettingsRow
                                        align="start"
                                        className="rounded-md px-3 py-3 transition-colors hover:bg-surface-hover/50"
                                        media={
                                            <span
                                                aria-hidden="true"
                                                className="mt-0.5 flex size-8 items-center justify-center rounded-md bg-surface-control/70 text-muted-foreground [&_svg]:size-4">
                                                <KeyMinimalisticIcon />
                                            </span>
                                        }
                                        title={
                                            <span className="flex min-w-0 items-center gap-2">
                                                <span className="truncate">{key.name}</span>
                                                {key.origin === 'quick-start' ? (
                                                    <Badge variant="secondary" className="shrink-0">
                                                        {m.api_keys_origin_quick_start()}
                                                    </Badge>
                                                ) : null}
                                            </span>
                                        }
                                        description={
                                            <ApiKeyDetails
                                                apiKey={key}
                                                locale={locale}
                                                projectNames={projectNames}
                                            />
                                        }
                                        control={
                                            <DropdownMenu>
                                                <DropdownMenuTrigger
                                                    render={
                                                        <IconButton
                                                            type="button"
                                                            size="icon-sm"
                                                            variant="ghost"
                                                            disabled={pending}
                                                            label={m.api_keys_manage({
                                                                name: key.name,
                                                            })}>
                                                            <MenuDotsVerticalIcon aria-hidden="true" />
                                                        </IconButton>
                                                    }
                                                />
                                                <DropdownMenuContent align="end">
                                                    <DropdownMenuItem
                                                        onClick={() => beginEditActions(key)}>
                                                        {m.api_keys_edit_actions()}
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem
                                                        variant="destructive"
                                                        onClick={() => {
                                                            setError(null)
                                                            setKeyToRevoke(key)
                                                        }}>
                                                        <TrashBinMinimalisticIcon aria-hidden="true" />
                                                        {m.api_keys_revoke()}
                                                    </DropdownMenuItem>
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        }
                                    />
                                </li>
                            ))}
                        </ul>
                    </SettingsCard>
                )}
                {grants !== null ? (
                    <SettingsSection
                        info={m.oauth_grants_description()}
                        id="connected-agents"
                        title={m.oauth_grants_title()}>
                        {grants.length === 0 ? (
                            <EmptyState
                                icon={<BotIcon aria-hidden="true" />}
                                layout="compact"
                                title={m.oauth_grants_empty()}
                            />
                        ) : (
                            <SettingsCard>
                                <ul aria-label={m.oauth_grants_title()} className="grid">
                                    {grants.map(grant => (
                                        <li key={grant.id}>
                                            <SettingsRow
                                                icon={<BotIcon />}
                                                title={
                                                    <span className="block truncate">
                                                        {grant.clientName}
                                                    </span>
                                                }
                                                description={
                                                    <GrantDetails
                                                        grant={grant}
                                                        locale={locale}
                                                        projectNames={projectNames}
                                                    />
                                                }
                                                control={
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="ghost"
                                                        disabled={pending}
                                                        onClick={() => {
                                                            setError(null)
                                                            setAgentToRevoke(grant)
                                                        }}>
                                                        {m.api_keys_revoke()}
                                                    </Button>
                                                }
                                            />
                                        </li>
                                    ))}
                                </ul>
                            </SettingsCard>
                        )}
                    </SettingsSection>
                ) : null}
            </SettingsPage>

            <Dialog
                open={createOpen}
                onOpenChange={open => {
                    if (!open && !pending) {
                        setCreateOpen(false)
                        resetCreateForm()
                    }
                }}>
                <DialogContent
                    size="form"
                    className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden">
                    <DialogHeader className="shrink-0">
                        <DialogTitle>{m.api_keys_create()}</DialogTitle>
                        <DialogDescription className="sr-only">
                            {m.api_keys_create_description()}
                        </DialogDescription>
                    </DialogHeader>
                    {error ? (
                        <div className="shrink-0">
                            <Alert variant="destructive">
                                <AlertTitle>{m.access_action_failed()}</AlertTitle>
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        </div>
                    ) : null}
                    <form className="flex min-h-0 flex-1 flex-col gap-4" onSubmit={handleCreate}>
                        <ScrollRegion
                            className="grid min-h-0 flex-1 content-start gap-4 pe-1"
                            rootClassName="flex min-h-0 flex-1 flex-col">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor="user-api-key-name">
                                    {m.api_keys_name()}
                                </FieldLabel>
                                <Input
                                    id="user-api-key-name"
                                    maxLength={100}
                                    onChange={event => setName(event.target.value)}
                                    placeholder={m.api_keys_name_placeholder()}
                                    value={name}
                                />
                            </Field>
                            <fieldset className="grid gap-2">
                                <legend className="text-sm font-medium">
                                    {m.api_keys_scope()}
                                </legend>
                                <label
                                    className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${scope === 'all' ? 'bg-secondary' : 'bg-surface-control hover:bg-muted'}`}>
                                    <input
                                        checked={scope === 'all'}
                                        className="size-4 accent-primary"
                                        name="user-api-key-scope"
                                        onChange={() => setScope('all')}
                                        type="radio"
                                        value="all"
                                    />
                                    <span className="min-w-0 truncate font-medium">
                                        {m.api_keys_scope_all()}
                                    </span>
                                </label>
                                <label
                                    className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${scope === 'selected' ? 'bg-secondary' : 'bg-surface-control hover:bg-muted'}`}>
                                    <input
                                        checked={scope === 'selected'}
                                        className="size-4 accent-primary"
                                        name="user-api-key-scope"
                                        onChange={() => setScope('selected')}
                                        type="radio"
                                        value="selected"
                                    />
                                    <span className="min-w-0 truncate font-medium">
                                        {m.api_keys_scope_selected_label()}
                                    </span>
                                </label>
                            </fieldset>

                            {scope === 'selected' ? (
                                <div className="grid gap-1.5">
                                    <Combobox
                                        autoHighlight
                                        items={projects}
                                        itemToStringLabel={(project: Project) => project.name}
                                        multiple
                                        onValueChange={values =>
                                            setSelectedProjectIds(values.map(project => project.id))
                                        }
                                        value={selectedProjects}>
                                        <ComboboxLabel className="sr-only">
                                            {m.api_keys_projects_placeholder()}
                                        </ComboboxLabel>
                                        <ComboboxTrigger
                                            aria-label={m.api_keys_projects_placeholder()}
                                            className="bg-surface-control">
                                            <ComboboxValue
                                                placeholder={m.api_keys_projects_placeholder()}>
                                                {(items: Project[]) => (
                                                    <span className="min-w-0 flex-1 truncate text-start">
                                                        {items.length === 0
                                                            ? m.api_keys_projects_placeholder()
                                                            : items.length === 1
                                                              ? items[0]?.name
                                                              : m.api_keys_projects_selected({
                                                                    count: items.length,
                                                                })}
                                                    </span>
                                                )}
                                            </ComboboxValue>
                                        </ComboboxTrigger>
                                        <ComboboxPortal>
                                            <ComboboxPositioner align="start" sideOffset={4}>
                                                <ComboboxPopup>
                                                    <div className="p-2">
                                                        <ComboboxInput
                                                            aria-label={m.api_keys_projects_search()}
                                                            placeholder={m.api_keys_projects_search()}
                                                        />
                                                    </div>
                                                    <ComboboxList>
                                                        {(project, index) => (
                                                            <ComboboxItem
                                                                index={index}
                                                                key={project.id}
                                                                value={project}>
                                                                <span className="min-w-0 flex-1 truncate">
                                                                    {project.name}
                                                                </span>
                                                                <ComboboxItemIndicator />
                                                            </ComboboxItem>
                                                        )}
                                                    </ComboboxList>
                                                    <ComboboxEmpty>
                                                        <div className="px-3 py-4 text-center">
                                                            {m.api_keys_no_projects()}
                                                        </div>
                                                    </ComboboxEmpty>
                                                </ComboboxPopup>
                                            </ComboboxPositioner>
                                        </ComboboxPortal>
                                    </Combobox>
                                </div>
                            ) : null}

                            <ApiKeyActionAccessFieldset
                                isInstanceAdmin={isInstanceAdmin}
                                name="create"
                                projectScope={scope}
                                scope={actionScope}
                                selectedCapabilities={selectedCapabilities}
                                onScopeChange={setActionScope}
                                onCapabilitiesChange={setSelectedCapabilities}
                            />

                            <Field className="gap-1.5">
                                <FieldLabel htmlFor="user-api-key-expiration">
                                    {m.api_keys_expiration()}
                                </FieldLabel>
                                <Select
                                    value={expirationDays}
                                    onValueChange={value => {
                                        if (value !== null) setExpirationDays(value)
                                    }}>
                                    <SelectTrigger id="user-api-key-expiration">
                                        <SelectValue>
                                            {expirationLabel(
                                                keyExpirationDays.find(
                                                    days => String(days) === expirationDays
                                                ) ?? 180
                                            )}
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent align="start">
                                        {keyExpirationDays.map(days => (
                                            <SelectItem key={days} value={String(days)}>
                                                {expirationLabel(days)}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </Field>
                        </ScrollRegion>
                        <DialogFooter className="shrink-0">
                            <DialogClose render={<Button type="button" variant="ghost" />}>
                                {m.common_cancel()}
                            </DialogClose>
                            <Button
                                type="submit"
                                disabled={
                                    pending ||
                                    (scope === 'selected' && selectedProjectIds.length === 0) ||
                                    (actionScope === 'selected' &&
                                        selectedCapabilities.length === 0)
                                }>
                                <AddIcon aria-hidden="true" />
                                {m.api_keys_create()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog
                open={keyToEditActions !== null}
                onOpenChange={open => !open && !pending && setKeyToEditActions(null)}>
                <DialogContent
                    size="form"
                    className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden">
                    <DialogHeader className="shrink-0">
                        <DialogTitle>{m.api_keys_edit_actions_title()}</DialogTitle>
                        <DialogDescription>{keyToEditActions?.name ?? ''}</DialogDescription>
                    </DialogHeader>
                    {error ? (
                        <div className="shrink-0">
                            <Alert variant="destructive">
                                <AlertTitle>{m.access_action_failed()}</AlertTitle>
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        </div>
                    ) : null}
                    <form
                        className="flex min-h-0 flex-1 flex-col gap-4"
                        onSubmit={handleUpdateActions}>
                        <ScrollRegion
                            className="min-h-0 flex-1"
                            rootClassName="flex min-h-0 flex-1 flex-col">
                            <ApiKeyActionAccessFieldset
                                isInstanceAdmin={isInstanceAdmin}
                                name="edit"
                                projectScope={
                                    keyToEditActions?.projectAccess === 'all' ? 'all' : 'selected'
                                }
                                scope={actionScope}
                                selectedCapabilities={selectedCapabilities}
                                onScopeChange={setActionScope}
                                onCapabilitiesChange={setSelectedCapabilities}
                            />
                        </ScrollRegion>
                        <DialogFooter className="shrink-0">
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={pending}
                                onClick={() => setKeyToEditActions(null)}>
                                {m.common_cancel()}
                            </Button>
                            <Button
                                type="submit"
                                disabled={
                                    pending ||
                                    (actionScope === 'selected' &&
                                        selectedCapabilities.length === 0)
                                }>
                                {m.api_keys_save_actions()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog
                open={keyToRevoke !== null}
                onOpenChange={open => !open && setKeyToRevoke(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.api_keys_revoke_title()}</DialogTitle>
                        <DialogDescription>
                            {m.api_keys_revoke_description({ name: keyToRevoke?.name ?? '' })}
                        </DialogDescription>
                    </DialogHeader>
                    {error ? (
                        <Alert variant="destructive">
                            <AlertTitle>{m.access_action_failed()}</AlertTitle>
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={pending}
                            onClick={() => void handleRevoke()}>
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {m.api_keys_revoke()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={cancelConfirmOpen}
                onOpenChange={open => {
                    if (!open && !cancellingConnection) setCancelConfirmOpen(false)
                }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.agent_connect_cancel_title()}</DialogTitle>
                        <DialogDescription>
                            {m.agent_connect_cancel_description()}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={cancellingConnection}
                            onClick={() => {
                                setCancellingConnection(true)
                                void cancelPendingConnection()
                                    .then(cancelled => {
                                        if (cancelled) {
                                            setReloadVersion(version => version + 1)
                                        }
                                    })
                                    .finally(() => {
                                        setCancellingConnection(false)
                                        setCancelConfirmOpen(false)
                                    })
                            }}>
                            {m.agent_connect_cancel_confirm()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={agentToRevoke !== null}
                onOpenChange={open => !open && setAgentToRevoke(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.oauth_grants_revoke_title()}</DialogTitle>
                        <DialogDescription>
                            {m.oauth_grants_revoke_description({
                                client: agentToRevoke?.clientName ?? '',
                            })}
                        </DialogDescription>
                    </DialogHeader>
                    {error ? (
                        <Alert variant="destructive">
                            <AlertTitle>{m.access_action_failed()}</AlertTitle>
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={pending}
                            onClick={() => void handleRevokeAgent()}>
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {m.api_keys_revoke()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}

function expirationLabel(days: (typeof keyExpirationDays)[number]) {
    if (days === 30) return m.api_keys_expiration_30_days()
    if (days === 90) return m.api_keys_expiration_90_days()
    if (days === 365) return m.api_keys_expiration_365_days()
    return m.api_keys_expiration_180_days()
}
