import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@postdot/ui/components/dialog'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'

import { EmptyState } from '@/components/empty-state'
import {
    ProviderApplicationForm,
    newProviderApplicationForm,
    providerApplicationInput,
} from '@/components/provider-application-form'
import type { ProviderApplicationFormState } from '@/components/provider-application-form'
import { ProviderApplicationRow } from '@/components/provider-application-row'
import {
    ProviderSetupRows,
    publicUrlWarning,
    type ProviderSetupTestOutcome,
} from '@/components/provider-setup-checklist'
import {
    SettingsCard,
    SettingsLoadingState,
    SettingsPage,
    SettingsStatusLine,
} from '@/components/settings-layout'
import {
    api,
    formatApiError,
    type ProviderApplication,
    type ProviderApplicationProvider,
    type ProviderApplicationUsage,
    type ProviderSetupChecklist,
    type ProviderSetupRow,
} from '@/lib/api'
import { buildDocsUrl, DOCS_PATHS } from '@/lib/docs-links'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'
import { defaultHandleResolver, readApplicationCallbacks } from '@/providers/application-settings'
import { providerRegistry } from '@/providers/registry'

const MAX_PROJECT_LIST_LENGTH = 60

function formatDisableImpact(usage: ProviderApplicationUsage, locale: string): string {
    const count = usage.connectedChannelCount
    const one = count === 1
    if (usage.projectCount === 0) {
        return one
            ? m.provider_apps_disable_impact_one()
            : m.provider_apps_disable_impact_other({ count: formatNumber(count, locale) })
    }
    const list =
        usage.projectCount <= 3 && usage.projectNames.length === usage.projectCount
            ? new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(
                  usage.projectNames
              )
            : null
    if (list !== null && list.length <= MAX_PROJECT_LIST_LENGTH) {
        return one
            ? m.provider_apps_disable_impact_one_named({ projects: list })
            : m.provider_apps_disable_impact_other_named({
                  count: formatNumber(count, locale),
                  projects: list,
              })
    }
    if (usage.projectCount === 1) {
        return one
            ? m.provider_apps_disable_impact_one_project_one()
            : m.provider_apps_disable_impact_other_project_one({
                  count: formatNumber(count, locale),
              })
    }
    return one
        ? m.provider_apps_disable_impact_one_projects({
              projectCount: formatNumber(usage.projectCount, locale),
          })
        : m.provider_apps_disable_impact_other_projects({
              count: formatNumber(count, locale),
              projectCount: formatNumber(usage.projectCount, locale),
          })
}

export function ProviderApplicationSettingsPage() {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const [applications, setApplications] = useState<ProviderApplication[] | null>(null)
    const [setup, setSetup] = useState<ProviderSetupChecklist | null>(null)
    const [setupTest, setSetupTest] = useState<ProviderSetupTestOutcome | null>(null)
    const [testingProvider, setTestingProvider] = useState<string | null>(null)
    const [callbacks, setCallbacks] = useState<Readonly<Record<string, string>>>({})
    const [editingId, setEditingId] = useState<string | null>(null)
    const [form, setForm] = useState<ProviderApplicationFormState>(newProviderApplicationForm)
    const [formOpen, setFormOpen] = useState(false)
    const [disableTarget, setDisableTarget] = useState<ProviderApplication | null>(null)
    const [disableUsage, setDisableUsage] = useState<ProviderApplicationUsage | null>(null)
    const [disableUsageError, setDisableUsageError] = useState<string | null>(null)
    const [disableUsageReload, setDisableUsageReload] = useState(0)
    const [disableError, setDisableError] = useState<string | null>(null)
    const [reloadVersion, setReloadVersion] = useState(0)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        setApplications(null)
        setSetup(null)
        setError(null)

        void Promise.all([api.listProviderApplications(), api.getProviderSetupChecklist()])
            .then(([response, checklist]) => {
                if (!cancelled) {
                    setApplications(response.applications)
                    setCallbacks(readApplicationCallbacks(response))
                    setSetup(checklist)
                    setFormOpen(false)
                }
            })
            .catch(caughtError => {
                if (!cancelled) setError(formatApiError(caughtError))
            })

        return () => {
            cancelled = true
        }
    }, [reloadVersion])

    useEffect(() => {
        if (disableTarget === null) return
        let cancelled = false
        setDisableUsage(null)
        setDisableUsageError(null)
        setDisableError(null)

        void api
            .getProviderApplicationUsage(disableTarget.id)
            .then(response => {
                if (!cancelled) setDisableUsage(response.usage)
            })
            .catch(caughtError => {
                if (!cancelled) setDisableUsageError(formatApiError(caughtError))
            })

        return () => {
            cancelled = true
        }
    }, [disableTarget, disableUsageReload])

    const editingApplication =
        editingId === null
            ? undefined
            : applications?.find(application => application.id === editingId)

    function beginEdit(application: ProviderApplication) {
        setEditingId(application.id)
        setFormOpen(true)
        setForm({
            providerId: application.providerId,
            name: application.name,
            clientId: application.clientId ?? '',
            clientMetadataUrl: application.clientMetadataUrl ?? '',
            handleResolver: application.handleResolver ?? defaultHandleResolver,
            oauthMode:
                application.oauthMode === 'web' || application.clientMetadataUrl !== null
                    ? 'web'
                    : 'loopback',
            clientSecret: '',
            isDefault: application.isDefault,
            quotePostsEnabled: application.quotePostsEnabled,
            meteredReadsEnabled: application.meteredReadsEnabled,
            communityManagementEnabled: application.communityManagementEnabled,
            memberFeedReadEnabled: application.memberFeedReadEnabled,
        })
        setError(null)
        setNotice(null)
    }

    function beginCreate(providerId?: ProviderApplicationProvider) {
        setEditingId(null)
        setForm(newProviderApplicationForm(providerId))
        setError(null)
        setNotice(null)
        setFormOpen(true)
    }

    /** The checklist hands over to the one credentials form, never its own copy. */
    function configureFromChecklist(row: ProviderSetupRow) {
        const saved =
            row.application === null
                ? undefined
                : applications?.find(application => application.id === row.application?.id)
        if (saved !== undefined) {
            beginEdit(saved)
            return
        }
        // A platform whose flow issues a token has no application form here.
        const provider = providerRegistry.get(row.providerId)?.applicationProvider
        if (provider !== undefined) beginCreate(provider)
    }

    function cancelEdit() {
        setEditingId(null)
        setForm(newProviderApplicationForm())
        setFormOpen(false)
        setError(null)
        setNotice(null)
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (pending) return

        await runAction(async () => {
            if (editingId === null) {
                await api.createProviderApplication(providerApplicationInput(form, true))
                await reloadApplications()
                setNotice(m.provider_apps_created())
            } else {
                await api.updateProviderApplication(
                    editingId,
                    providerApplicationInput(form, false)
                )
                await reloadApplications()
                setNotice(m.provider_apps_updated())
            }
            setEditingId(null)
            setForm(newProviderApplicationForm())
            setFormOpen(false)
        })
    }

    async function makeDefault(application: ProviderApplication) {
        await runAction(async () => {
            await api.updateProviderApplication(application.id, {
                isDefault: true,
                state: 'active',
            })
            await reloadApplications()
            setNotice(m.provider_apps_updated())
        })
    }

    async function toggleState(application: ProviderApplication) {
        if (application.state === 'active') {
            setDisableTarget(application)
            return
        }
        await runAction(async () => {
            await api.updateProviderApplication(application.id, {
                state: 'active',
                isDefault: application.isDefault,
            })
            await reloadApplications()
            setNotice(m.provider_apps_updated())
        })
    }

    function closeDisableDialog() {
        setDisableTarget(null)
        setDisableUsage(null)
        setDisableUsageError(null)
        setDisableError(null)
    }

    async function confirmDisable() {
        if (disableTarget === null || disableUsage === null || pending) return
        setDisableError(null)
        setPending(true)
        try {
            await api.updateProviderApplication(disableTarget.id, {
                state: 'disabled',
                isDefault: false,
            })
            await reloadApplications()
            closeDisableDialog()
            setNotice(m.provider_apps_updated())
        } catch (caughtError) {
            setDisableError(formatApiError(caughtError))
        } finally {
            setPending(false)
        }
    }

    /**
     * The test asks the platform one question about what is saved here. It
     * restores nothing and changes no state, so the checklist keeps its word
     * until the operator saves something.
     */
    async function testFromChecklist(row: ProviderSetupRow) {
        setTestingProvider(row.providerId)
        setSetupTest(null)
        try {
            const result = await api.testProviderSetup(row.providerId)
            setSetupTest({ providerId: row.providerId, result, failed: false })
        } catch {
            setSetupTest({ providerId: row.providerId, result: null, failed: true })
        } finally {
            setTestingProvider(null)
        }
    }

    async function reloadApplications() {
        void queryClient.invalidateQueries({ queryKey: ['provider-applications'], exact: true })
        const [response, checklist] = await Promise.all([
            api.listProviderApplications(),
            api.getProviderSetupChecklist(),
        ])
        setApplications(response.applications)
        setCallbacks(readApplicationCallbacks(response))
        setSetup(checklist)
    }

    async function runAction(action: () => Promise<void>) {
        setError(null)
        setNotice(null)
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
        <Dialog
            open={formOpen}
            onOpenChange={open => {
                if (!open && !pending) cancelEdit()
            }}>
            <SettingsPage
                title={m.provider_apps_title()}
                action={
                    applications !== null && applications.length > 0 ? (
                        <DialogTrigger
                            onClick={() => beginCreate()}
                            render={<Button disabled={pending} />}>
                            <AddIcon aria-hidden="true" />
                            {m.provider_apps_new()}
                        </DialogTrigger>
                    ) : undefined
                }>
                {error && !formOpen ? (
                    <Alert className="mt-6" variant="destructive">
                        <AlertTitle>{m.provider_apps_action_failed()}</AlertTitle>
                        <AlertDescription className="flex flex-wrap items-center gap-2">
                            <span>{error}</span>
                            {applications === null ? (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setReloadVersion(current => current + 1)}>
                                    <RefreshIcon aria-hidden="true" />
                                    {m.common_retry()}
                                </Button>
                            ) : null}
                        </AlertDescription>
                    </Alert>
                ) : null}
                {notice ? (
                    <div
                        className="mt-6 flex items-center gap-2 text-sm text-state-success"
                        role="status">
                        <CheckIcon aria-hidden="true" className="size-4" />
                        <span>{notice}</span>
                    </div>
                ) : null}

                {setup !== null && publicUrlWarning(setup.publicUrl) !== null ? (
                    <div className="mt-6">
                        <SettingsStatusLine warning>
                            <span>{publicUrlWarning(setup.publicUrl)}</span>{' '}
                            <a
                                className="underline underline-offset-4 hover:text-foreground"
                                href={buildDocsUrl(DOCS_PATHS.providerConfiguration)}
                                rel="noopener noreferrer"
                                target="_blank">
                                {m.provider_setup_public_url_link()}
                            </a>
                        </SettingsStatusLine>
                    </div>
                ) : null}

                <div className="mt-6" id="platforms">
                    {applications === null && !error ? (
                        <SettingsLoadingState label={m.provider_apps_loading()} rows={3} />
                    ) : applications === null ? null : applications.length === 0 ? (
                        <EmptyState
                            action={
                                <Button
                                    disabled={pending}
                                    type="button"
                                    onClick={() => beginCreate()}>
                                    <AddIcon aria-hidden="true" />
                                    {m.provider_apps_new()}
                                </Button>
                            }
                            description={m.provider_apps_empty_description()}
                            illustration="network"
                            title={m.provider_apps_empty()}
                        />
                    ) : (
                        <SettingsCard>
                            {applications.map(application => (
                                <ProviderApplicationRow
                                    key={application.id}
                                    application={application}
                                    disabled={pending}
                                    onEdit={beginEdit}
                                    onMakeDefault={makeDefault}
                                    onToggleState={toggleState}
                                />
                            ))}
                        </SettingsCard>
                    )}
                </div>

                {setup !== null ? (
                    <details
                        className="group mt-8 rounded-lg border border-border/70 bg-surface-raised/60"
                        id="platform-setup">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                            <h2 className="text-sm font-medium">{m.provider_setup_title()}</h2>
                            <AltArrowDownIcon
                                aria-hidden="true"
                                className="size-4 transition-transform duration-(--duration-fast) group-open:rotate-180"
                            />
                        </summary>
                        <div className="border-t border-border/60 p-4">
                            <ProviderSetupRows
                                checklist={setup}
                                disabled={pending}
                                hidePublicUrlWarning
                                onConfigure={configureFromChecklist}
                                onTest={testFromChecklist}
                                testResult={setupTest}
                                testingProvider={testingProvider}
                            />
                        </div>
                    </details>
                ) : null}
            </SettingsPage>
            <DialogContent
                size="form"
                className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden bg-surface-raised"
                showCloseButton={!pending}>
                <DialogTitle className="shrink-0 pe-6">
                    {editingId === null ? m.provider_apps_new() : m.provider_apps_edit()}
                </DialogTitle>
                {error ? (
                    <Alert variant="destructive">
                        <AlertTitle>{m.provider_apps_action_failed()}</AlertTitle>
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                ) : null}
                <ProviderApplicationForm
                    editingApplication={editingApplication}
                    editingId={editingId}
                    form={form}
                    callbacks={callbacks}
                    setupRow={setup?.providers.find(row => row.providerId === form.providerId)}
                    onCancel={cancelEdit}
                    onFormChange={setForm}
                    onSubmit={event => void handleSubmit(event)}
                    pending={pending}
                />
            </DialogContent>
            <Dialog
                open={disableTarget !== null}
                onOpenChange={open => {
                    if (!open && !pending) closeDisableDialog()
                }}>
                <DialogContent
                    className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden bg-surface-raised"
                    showCloseButton={!pending}>
                    <DialogHeader className="shrink-0 pe-8">
                        <DialogTitle>
                            {disableTarget
                                ? m.provider_apps_disable_confirm_title({
                                      name: disableTarget.name,
                                  })
                                : ''}
                        </DialogTitle>
                        <DialogDescription>
                            {disableUsage === null && disableUsageError === null
                                ? m.provider_apps_disable_loading()
                                : disableUsage === null
                                  ? m.provider_apps_disable_usage_failed()
                                  : disableUsage.connectedChannelCount === 0
                                    ? m.provider_apps_disable_confirm_unused()
                                    : formatDisableImpact(disableUsage, locale)}
                        </DialogDescription>
                    </DialogHeader>
                    {disableUsageError !== null ||
                    (disableUsage !== null && disableUsage.connectedChannelCount > 0) ||
                    disableError !== null ? (
                        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain">
                            {disableUsageError !== null ? (
                                <Alert variant="destructive">
                                    <AlertDescription className="flex flex-wrap items-center gap-2">
                                        <span>{disableUsageError}</span>
                                        <Button
                                            size="sm"
                                            type="button"
                                            variant="ghost"
                                            onClick={() =>
                                                setDisableUsageReload(current => current + 1)
                                            }>
                                            <RefreshIcon aria-hidden="true" />
                                            {m.common_retry()}
                                        </Button>
                                    </AlertDescription>
                                </Alert>
                            ) : disableUsage !== null && disableUsage.connectedChannelCount > 0 ? (
                                <>
                                    <p className="rounded-md border border-border bg-muted/60 px-3 py-2.5 text-sm text-foreground">
                                        {disableUsage.connectedChannelCount === 1
                                            ? m.provider_apps_disable_confirm_consequence_one()
                                            : m.provider_apps_disable_confirm_consequence()}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        {m.provider_apps_disable_confirm_undo()}
                                    </p>
                                </>
                            ) : null}
                            {disableError ? (
                                <p className="text-sm text-state-failed" role="alert">
                                    {disableError}
                                </p>
                            ) : null}
                        </div>
                    ) : null}
                    <DialogFooter className="shrink-0 flex-wrap">
                        <Button
                            disabled={pending}
                            onClick={closeDisableDialog}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            disabled={pending || disableUsage === null}
                            onClick={() => void confirmDisable()}
                            size="sm"
                            type="button"
                            variant="destructive">
                            {m.provider_apps_disable()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </Dialog>
    )
}
