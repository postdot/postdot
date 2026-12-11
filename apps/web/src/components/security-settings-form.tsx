import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Switch } from '@postdot/ui/components/switch'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { ShieldKeyholeIcon } from '@solar-icons/react/linear/shield-keyhole'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    useTransientStatus,
    SettingsSection,
} from '@/components/settings-layout'
import { TwoFactorSetupFlow } from '@/components/two-factor-setup'
import { api, type SecuritySettings } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export function SecuritySettingsForm() {
    const client = useQueryClient()
    const query = useQuery({
        queryKey: ['installation-security-settings'],
        queryFn: api.getSecuritySettings,
    })

    if (query.isPending) {
        return <SettingsLoadingState label={m.common_loading()} />
    }
    if (query.isError) {
        return (
            <SettingsErrorState
                message={m.security_policy_save_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    }

    return (
        <SecuritySettingsFields
            initial={query.data}
            onSaved={value => client.setQueryData(['installation-security-settings'], value)}
        />
    )
}

function SecuritySettingsFields({
    initial,
    onSaved,
}: {
    readonly initial: SecuritySettings
    readonly onSaved: (value: SecuritySettings) => void
}) {
    const { session } = useDashboardGlobal()
    const router = useRouter()
    const [requireTwoFactor, setRequireTwoFactor] = useState(initial.requireTwoFactor)
    const [pending, setPending] = useState(false)
    const [setupPending, setSetupPending] = useState(false)
    const [confirmStep, setConfirmStep] = useState<null | 'confirm' | 'setup'>(null)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const [dialogError, setDialogError] = useState<string | null>(null)
    const adminHasTwoFactor = session.user.twoFactorEnabled === true
    const dialogBusy = pending || setupPending

    function handleCheckedChange(checked: boolean) {
        if (pending) return
        setNotice(null)
        setError(null)
        if (checked) {
            setDialogError(null)
            setConfirmStep('confirm')
            return
        }
        void persist(false)
    }

    async function persist(nextValue: boolean) {
        setPending(true)
        setNotice(null)
        setError(null)
        setDialogError(null)
        try {
            const saved = await api.saveSecuritySettings({ requireTwoFactor: nextValue })
            setRequireTwoFactor(saved.requireTwoFactor)
            onSaved(saved)
            setConfirmStep(null)
            setNotice(m.security_policy_saved())
            await router.invalidate()
        } catch {
            if (confirmStep !== null) {
                setDialogError(m.security_policy_save_failed())
            } else {
                setError(m.security_policy_save_failed())
            }
        } finally {
            setPending(false)
        }
    }

    function handleDialogOpenChange(nextOpen: boolean) {
        if (dialogBusy) return
        if (!nextOpen) {
            const wasInSetup = confirmStep === 'setup'
            setConfirmStep(null)
            setDialogError(null)
            if (wasInSetup) {
                void router.invalidate()
            }
        }
    }

    return (
        <SettingsSection id="instance-security" title={m.security_policy_title()}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            checked={requireTwoFactor}
                            disabled={pending}
                            id="security-require-two-factor"
                            onCheckedChange={handleCheckedChange}
                        />
                    }
                    description={m.security_policy_require_two_factor_description()}
                    htmlFor="security-require-two-factor"
                    icon={<ShieldKeyholeIcon />}
                    title={m.security_policy_require_two_factor()}
                />
            </SettingsCard>
            {error ? (
                <p className="text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
            {notice ? (
                <p className="text-sm text-state-success" role="status">
                    {notice}
                </p>
            ) : null}
            <Dialog onOpenChange={handleDialogOpenChange} open={confirmStep !== null}>
                <DialogContent
                    className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden bg-surface-raised sm:max-w-md"
                    showCloseButton={false}>
                    {!dialogBusy ? (
                        <DialogClose
                            render={
                                <IconButton
                                    className="absolute top-2 right-2"
                                    label={m.common_close()}
                                    size="icon-sm"
                                    type="button"
                                    variant="ghost"
                                />
                            }>
                            <CloseIcon aria-hidden="true" />
                        </DialogClose>
                    ) : null}
                    {confirmStep === 'setup' ? (
                        <>
                            <DialogHeader className="shrink-0 pr-8">
                                <DialogTitle>{m.security_policy_setup_first_title()}</DialogTitle>
                                <DialogDescription>
                                    {m.security_policy_setup_first_hint()}
                                </DialogDescription>
                            </DialogHeader>
                            <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain">
                                <TwoFactorSetupFlow
                                    cancelLabel={m.common_cancel()}
                                    doneLabel={m.security_policy_setup_done_require()}
                                    onCancel={() => {
                                        if (dialogBusy) return
                                        setDialogError(null)
                                        setConfirmStep('confirm')
                                    }}
                                    onComplete={() => void persist(true)}
                                    onPendingChange={setSetupPending}
                                />
                                {dialogError ? (
                                    <p className="text-sm text-state-failed" role="alert">
                                        {dialogError}
                                    </p>
                                ) : null}
                            </div>
                        </>
                    ) : (
                        <>
                            <DialogHeader className="shrink-0 pr-8">
                                <DialogTitle>
                                    {m.security_policy_require_confirm_title()}
                                </DialogTitle>
                                <DialogDescription>
                                    {m.security_policy_require_confirm_description()}
                                </DialogDescription>
                            </DialogHeader>
                            <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain">
                                {!adminHasTwoFactor ? (
                                    <p className="rounded-md border border-border bg-muted/60 px-3 py-2.5 text-sm text-foreground">
                                        {m.security_policy_require_confirm_admin_not_enrolled()}
                                    </p>
                                ) : null}
                                <p className="text-sm text-muted-foreground">
                                    {m.security_policy_require_confirm_undo()}
                                </p>
                                {dialogError ? (
                                    <p className="text-sm text-state-failed" role="alert">
                                        {dialogError}
                                    </p>
                                ) : null}
                            </div>
                            <DialogFooter className="shrink-0 flex-wrap">
                                <Button
                                    disabled={pending}
                                    onClick={() => handleDialogOpenChange(false)}
                                    size="sm"
                                    type="button"
                                    variant="outline">
                                    {m.common_cancel()}
                                </Button>
                                {!adminHasTwoFactor ? (
                                    <>
                                        <Button
                                            disabled={pending}
                                            onClick={() => void persist(true)}
                                            size="sm"
                                            type="button"
                                            variant="outline">
                                            {m.security_policy_require_now()}
                                        </Button>
                                        <Button
                                            disabled={pending}
                                            onClick={() => {
                                                setDialogError(null)
                                                setConfirmStep('setup')
                                            }}
                                            size="sm"
                                            type="button">
                                            {m.security_policy_setup_first()}
                                        </Button>
                                    </>
                                ) : (
                                    <Button
                                        disabled={pending}
                                        onClick={() => void persist(true)}
                                        size="sm"
                                        type="button">
                                        {m.security_policy_require_confirm_submit()}
                                    </Button>
                                )}
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </SettingsSection>
    )
}
