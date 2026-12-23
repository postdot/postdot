import { Button } from '@postdot/ui/components/button'
import { FieldError, FieldGroup } from '@postdot/ui/components/field'
import { CheckIcon } from '@solar-icons/react/linear/check'
import {
    type Dispatch,
    type FormEvent,
    type RefObject,
    type SetStateAction,
    useEffect,
    useRef,
    useState,
} from 'react'

import {
    ApplicationCredentialFields,
    ApplicationDefaultField,
    applicationOptionDefaults,
    ApplicationOptionFields,
    ApplicationPlatformBadge,
    ApplicationPlatformMark,
    ApplicationPlatformPicker,
    ApplicationPlatformPill,
    selectApplicationPlatform,
} from '@/components/provider-application-form-fields'
import { PlatformSetupSummary } from '@/components/provider-setup-checklist'
import {
    type ProviderApplication,
    type ProviderApplicationInput,
    type ProviderApplicationProvider,
    type ProviderSetupRow,
} from '@/lib/api'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'
import { defaultApplicationProvider, defaultHandleResolver } from '@/providers/application-settings'
import type { ProviderDefinition } from '@/providers/contract'
import { providerRegistry } from '@/providers/registry'

export interface ProviderApplicationFormState {
    readonly providerId: ProviderApplicationProvider
    readonly name: string
    readonly clientId: string
    readonly clientMetadataUrl: string
    readonly handleResolver: string
    readonly oauthMode: 'loopback' | 'web'
    readonly clientSecret: string
    readonly isDefault: boolean
    /** Native quote posts, for applications whose platform grants quotes by API plan. */
    readonly quotePostsEnabled: boolean
    readonly meteredReadsEnabled: boolean
    readonly communityManagementEnabled: boolean
    readonly memberFeedReadEnabled: boolean
}

export function newProviderApplicationForm(
    providerId: ProviderApplicationProvider = defaultApplicationProvider
): ProviderApplicationFormState {
    return {
        providerId,
        name: '',
        clientId: '',
        clientMetadataUrl: '',
        handleResolver: defaultHandleResolver,
        oauthMode: 'loopback',
        clientSecret: '',
        isDefault: false,
        ...applicationOptionDefaults,
    }
}

interface ProviderApplicationFormProps {
    readonly editingApplication?: ProviderApplication
    readonly editingId: string | null
    readonly form: ProviderApplicationFormState
    readonly onCancel: () => void
    readonly onFormChange: Dispatch<SetStateAction<ProviderApplicationFormState>>
    readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
    readonly pending: boolean
    readonly callbacks: Readonly<Record<string, string>>
    readonly setupRow?: ProviderSetupRow
}

/**
 * Creating an application walks through platform, credentials and options, so the
 * first decision is which platform to set up rather than a field. Editing an existing
 * application keeps one direct form: its platform is already settled.
 */
export function ProviderApplicationForm(props: ProviderApplicationFormProps) {
    return props.editingId === null ? (
        <ProviderApplicationWizard {...props} />
    ) : (
        <ProviderApplicationFormView {...props} />
    )
}

const WIZARD_STEPS = ['platform', 'credentials', 'options'] as const
type WizardStep = (typeof WIZARD_STEPS)[number]

function ProviderApplicationWizard({
    editingId,
    form,
    onCancel,
    onFormChange,
    onSubmit,
    pending,
    callbacks,
    setupRow,
}: ProviderApplicationFormProps) {
    const [step, setStep] = useState<WizardStep>('platform')
    const [showsErrors, setShowsErrors] = useState(false)
    const stepLabelRef = useRef<HTMLSpanElement | null>(null)
    const firstRenderRef = useRef(true)
    const provider = providerRegistry.get(form.providerId)
    const application = provider?.application
    const nameMissing = form.name.trim() === ''
    const credentialsReady = application?.canSubmit(form, undefined) === true
    const canSubmit = !nameMissing && credentialsReady

    // Move focus to the new step's name so keyboard order follows the steps.
    useEffect(() => {
        if (firstRenderRef.current) {
            firstRenderRef.current = false
            return
        }
        stepLabelRef.current?.focus()
    }, [step])

    // A confirm step that can no longer be submitted sends the operator back to the
    // field it is missing, never to a dead Create button.
    useEffect(() => {
        if (step !== 'options' || canSubmit) return
        setShowsErrors(true)
        setStep('credentials')
    }, [canSubmit, step])

    function show(step: WizardStep) {
        setShowsErrors(false)
        setStep(step)
    }

    function advance() {
        if (step === 'platform') return show('credentials')
        if (!canSubmit) {
            setShowsErrors(true)
            return
        }
        show('options')
    }

    /** Enter advances a step instead of creating an application from a half-filled form. */
    function submit(event: FormEvent<HTMLFormElement>) {
        if (step === 'options' && canSubmit) {
            onSubmit(event)
            return
        }
        event.preventDefault()
        advance()
    }

    return (
        <form className="flex min-h-0 flex-1 flex-col gap-4" onSubmit={submit}>
            <WizardProgress current={step} labelRef={stepLabelRef} />
            <fieldset disabled={pending} className="min-h-0 min-w-0 space-y-4 overflow-y-auto">
                {step === 'platform' ? (
                    <ApplicationPlatformPicker
                        providerId={form.providerId}
                        onSelect={(next: ProviderDefinition) =>
                            selectApplicationPlatform(onFormChange, next)
                        }
                    />
                ) : null}

                {step === 'credentials' ? (
                    <>
                        <ApplicationPlatformPill
                            providerId={form.providerId}
                            onChange={() => show('platform')}
                            disabled={pending}
                        />
                        {setupRow !== undefined ? (
                            <PlatformSetupSummary defaultOpen row={setupRow} />
                        ) : null}
                        <FieldGroup className="gap-4">
                            <ApplicationCredentialFields
                                editingId={editingId}
                                form={form}
                                onFormChange={onFormChange}
                                preserveSecret={false}
                                callbacks={callbacks}
                                invalidName={showsErrors && nameMissing}
                            />
                        </FieldGroup>
                        {showsErrors && credentialsReady === false ? (
                            <FieldError>{m.provider_apps_credentials_incomplete()}</FieldError>
                        ) : null}
                    </>
                ) : null}

                {step === 'options' ? (
                    <>
                        <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-surface-raised px-3 py-2.5">
                            <ApplicationPlatformMark providerId={form.providerId} />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">
                                    {form.name.trim()}
                                </span>
                                <span className="block truncate text-xs text-muted-foreground">
                                    {application?.label()}
                                </span>
                            </span>
                        </div>
                        <FieldGroup className="gap-4">
                            <ApplicationOptionFields
                                editingId={editingId}
                                form={form}
                                onFormChange={onFormChange}
                                preserveSecret={false}
                                callbacks={callbacks}
                            />
                            <ApplicationDefaultField
                                form={form}
                                onFormChange={onFormChange}
                                disabled={pending}
                            />
                        </FieldGroup>
                    </>
                ) : null}
            </fieldset>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pt-1">
                <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
                    {m.common_cancel()}
                </Button>
                <div className="flex flex-wrap justify-end gap-2">
                    {step === 'options' ? (
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => show('credentials')}
                            disabled={pending}>
                            {m.common_back()}
                        </Button>
                    ) : null}
                    {/* Distinct keys so React replaces the button instead of turning it
                        into a submit button under a pointer that is still pressed. */}
                    {step === 'options' ? (
                        <Button key="create" type="submit" disabled={!canSubmit || pending}>
                            {m.provider_apps_create()}
                        </Button>
                    ) : (
                        <Button key="continue" type="button" onClick={advance} disabled={pending}>
                            {m.common_continue()}
                        </Button>
                    )}
                </div>
            </div>
        </form>
    )
}

function WizardProgress({
    current,
    labelRef,
}: {
    readonly current: WizardStep
    readonly labelRef: RefObject<HTMLSpanElement | null>
}) {
    const labels = [
        m.provider_apps_step_platform,
        m.provider_apps_step_credentials,
        m.provider_apps_step_options,
    ]
    const currentStep = WIZARD_STEPS.indexOf(current) + 1
    return (
        <ol className="flex w-full min-w-0 shrink-0 items-center gap-2 sm:gap-3">
            {labels.map((label, index) => {
                const number = index + 1
                const done = number < currentStep
                const active = number === currentStep
                return (
                    <li key={label.toString()} className="flex min-w-0 items-center gap-2 sm:gap-3">
                        {index > 0 ? (
                            <span
                                aria-hidden="true"
                                className="h-px w-3 shrink-0 bg-border sm:w-6"
                            />
                        ) : null}
                        <span
                            aria-hidden="true"
                            className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium ${
                                done
                                    ? 'bg-surface-selected text-foreground'
                                    : active
                                      ? 'bg-primary text-primary-foreground'
                                      : 'bg-secondary text-muted-foreground'
                            }`}>
                            {done ? (
                                <CheckIcon className="size-3.5" />
                            ) : (
                                formatMessageNumber(number)
                            )}
                        </span>
                        <span
                            ref={active ? labelRef : undefined}
                            tabIndex={active ? -1 : undefined}
                            aria-current={active ? 'step' : undefined}
                            className={`min-w-0 truncate rounded-sm text-xs focus:ring-2 focus:ring-ring/50 focus:outline-none sm:text-sm ${
                                active ? '' : 'max-sm:hidden'
                            } ${active || done ? 'font-medium' : 'text-muted-foreground'}`}>
                            {label()}
                        </span>
                    </li>
                )
            })}
        </ol>
    )
}

/** One form for an existing application: its platform is fixed, everything else edits in place. */
function ProviderApplicationFormView({
    editingApplication,
    editingId,
    form,
    onCancel,
    onFormChange,
    onSubmit,
    pending,
    callbacks,
    setupRow,
}: ProviderApplicationFormProps) {
    const canSubmit =
        form.name.trim() !== '' &&
        providerRegistry.get(form.providerId)?.application?.canSubmit(form, editingApplication) ===
            true

    return (
        <form className="flex min-h-0 flex-1 flex-col gap-4" onSubmit={onSubmit}>
            <fieldset disabled={pending} className="min-h-0 min-w-0 space-y-5 overflow-y-auto">
                <ApplicationPlatformBadge providerId={form.providerId} />
                {setupRow !== undefined ? (
                    <PlatformSetupSummary defaultOpen={false} row={setupRow} />
                ) : null}
                <FieldGroup className="gap-4">
                    <ApplicationCredentialFields
                        editingId={editingId}
                        form={form}
                        onFormChange={onFormChange}
                        preserveSecret={editingApplication?.hasClientSecret === true}
                        callbacks={callbacks}
                        invalidName={false}
                    />
                    <ApplicationOptionFields
                        editingId={editingId}
                        form={form}
                        onFormChange={onFormChange}
                        preserveSecret={editingApplication?.hasClientSecret === true}
                        callbacks={callbacks}
                    />
                    <ApplicationDefaultField
                        form={form}
                        onFormChange={onFormChange}
                        disabled={
                            pending || (editingApplication?.isDefault === true && form.isDefault)
                        }
                    />
                </FieldGroup>
            </fieldset>
            <div className="flex shrink-0 flex-wrap justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
                    {m.common_cancel()}
                </Button>
                <Button type="submit" disabled={!canSubmit || pending}>
                    {m.provider_apps_save()}
                </Button>
            </div>
        </form>
    )
}

export function providerApplicationInput(
    form: ProviderApplicationFormState,
    includeProvider: true
): ProviderApplicationInput
export function providerApplicationInput(
    form: ProviderApplicationFormState,
    includeProvider: false
): Omit<ProviderApplicationInput, 'providerId'>
export function providerApplicationInput(
    form: ProviderApplicationFormState,
    includeProvider: boolean
): ProviderApplicationInput | Omit<ProviderApplicationInput, 'providerId'> {
    const application = providerRegistry.get(form.providerId)?.application
    if (!application) throw new Error('Provider application is not installed')
    return {
        ...(includeProvider ? { providerId: form.providerId } : {}),
        name: form.name.trim(),
        isDefault: form.isDefault,
        ...application.input(form),
    }
}
