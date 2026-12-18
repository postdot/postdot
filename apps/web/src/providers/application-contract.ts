import type { ComponentType, Dispatch, SetStateAction } from 'react'

import type { ProviderApplicationFormState } from '@/components/provider-application-form'
import type { ProviderApplication, ProviderApplicationInput } from '@/lib/api'
export interface ProviderApplicationFieldsProps {
    readonly form: ProviderApplicationFormState
    readonly onFormChange: Dispatch<SetStateAction<ProviderApplicationFormState>>
    readonly editingId: string | null
    readonly preserveSecret: boolean
    readonly callbacks: Readonly<Record<string, string | undefined>>
}
export interface OAuthApplicationFields {
    readonly numeric?: boolean
    readonly clientLabel?: () => string
    readonly secretLabel?: () => string
    readonly callback?: string
    readonly callbackLabel?: () => string
    readonly callbackHelp?: () => string
    readonly httpsHelp?: () => string
}
export interface ProviderApplicationDefinition {
    readonly label: () => string
    /** One line saying what this platform's application lets Postdot do, on its picker card. */
    readonly subtitle: () => string
    readonly defaults?: Partial<ProviderApplicationFormState>
    /** Credential fields, shown on the credentials step and in the edit view. */
    readonly Fields: ComponentType<ProviderApplicationFieldsProps>
    /** Platform-specific switches, shown on the options step and in the edit view. */
    readonly Options?: ComponentType<ProviderApplicationFieldsProps>
    /** The public guide for creating this application, when one is published. */
    readonly Guide?: ComponentType
    readonly canSubmit: (form: ProviderApplicationFormState, saved?: ProviderApplication) => boolean
    readonly input: (
        form: ProviderApplicationFormState
    ) => Omit<ProviderApplicationInput, 'providerId' | 'name' | 'isDefault'>
    readonly status: (saved: ProviderApplication) => string
}
