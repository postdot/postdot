import { Button } from '@postdot/ui/components/button'
import {
    Field,
    FieldContent,
    FieldGroup,
    FieldLabel,
    FieldTitle,
} from '@postdot/ui/components/field'
import { Switch } from '@postdot/ui/components/switch'
import { type Dispatch, type FormEvent, type SetStateAction } from 'react'

import { ProviderApplicationFormFields } from '@/components/provider-application-form-fields'
import {
    type ProviderApplication,
    type ProviderApplicationInput,
    type ProviderApplicationProvider,
} from '@/lib/api'
import * as m from '@/paraglide/messages.js'
import { defaultApplicationProvider, defaultHandleResolver } from '@/providers/application-settings'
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

export function newProviderApplicationForm(): ProviderApplicationFormState {
    return {
        providerId: defaultApplicationProvider,
        name: '',
        clientId: '',
        clientMetadataUrl: '',
        handleResolver: defaultHandleResolver,
        oauthMode: 'loopback',
        clientSecret: '',
        isDefault: false,
        quotePostsEnabled: false,
        meteredReadsEnabled: false,
        communityManagementEnabled: false,
        memberFeedReadEnabled: false,
    }
}

export function ProviderApplicationForm({
    editingApplication,
    editingId,
    form,
    onCancel,
    onFormChange,
    onSubmit,
    pending,
    callbacks,
}: {
    readonly editingApplication?: ProviderApplication
    readonly editingId: string | null
    readonly form: ProviderApplicationFormState
    readonly onCancel: () => void
    readonly onFormChange: Dispatch<SetStateAction<ProviderApplicationFormState>>
    readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
    readonly pending: boolean
    readonly callbacks: Readonly<Record<string, string>>
}) {
    const canSubmit =
        form.name.trim() !== '' &&
        providerRegistry.get(form.providerId)?.application?.canSubmit(form, editingApplication) ===
            true

    return (
        <form className="flex min-h-0 flex-1 flex-col gap-4" onSubmit={onSubmit}>
            <fieldset disabled={pending} className="min-h-0 min-w-0 space-y-5 overflow-y-auto">
                <FieldGroup className="gap-4">
                    <ProviderApplicationFormFields
                        editingId={editingId}
                        form={form}
                        onFormChange={onFormChange}
                        callbacks={callbacks}
                        preserveSecret={editingApplication?.hasClientSecret === true}
                    />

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
                            disabled={
                                pending ||
                                (editingApplication?.isDefault === true && form.isDefault)
                            }
                        />
                        <FieldContent>
                            <FieldLabel htmlFor="provider-application-default">
                                <FieldTitle>{m.provider_apps_default()}</FieldTitle>
                            </FieldLabel>
                        </FieldContent>
                    </Field>
                </FieldGroup>
            </fieldset>
            <div className="flex shrink-0 flex-wrap justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
                    {m.common_cancel()}
                </Button>
                <Button type="submit" disabled={!canSubmit || pending}>
                    {editingId === null ? m.provider_apps_create() : m.provider_apps_save()}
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
