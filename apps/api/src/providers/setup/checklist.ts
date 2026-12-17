import type { ProviderApplicationConfiguration } from '@postdot/db'

import {
    providerSetupDeclarations,
    type ProviderSetupCredential,
    type ProviderSetupDeclaration,
    type ProviderSetupReview,
} from './declarations'
import {
    buildCallbackUrl,
    readInstallationPublicUrl,
    type InstallationPublicUrl,
} from './public-url'

/**
 * What an operator has left to do for one platform, in one word. Each state is
 * a fact about this installation, never a guess about the platform's own
 * portal:
 * - `not_set_up`: no application is saved here, or no channel uses a token flow.
 * - `needs_callback`: an application exists, but this installation's public
 *   address cannot be registered as its redirect.
 * - `needs_review`: the platform's approval is required and the saved
 *   application does not record it yet.
 * - `ready`: nothing is missing on this installation. The operator still
 *   registers the shown callback and scopes at the platform.
 */
export type ProviderSetupState = 'not_set_up' | 'needs_callback' | 'ready' | 'needs_review'

export interface ProviderSetupApplication {
    readonly id: string
    readonly name: string
    readonly hasClientSecret: boolean
}

export interface ProviderSetupRow {
    readonly providerId: string
    readonly credential: ProviderSetupCredential
    readonly state: ProviderSetupState
    /** The exact redirect to register, or null when the platform flow owns it. */
    readonly callbackUrl: string | null
    readonly scopes: readonly string[]
    readonly review: ProviderSetupReview
    /** The setup guide under /docs/providers. */
    readonly guide: string
    /** The saved application, when this installation stores one. */
    readonly application: ProviderSetupApplication | null
    /** Channels already connecting through this provider. */
    readonly connectedChannelCount: number
}

export interface ProviderSetupChecklist {
    readonly publicUrl: InstallationPublicUrl
    readonly providers: readonly ProviderSetupRow[]
}

export interface ProviderSetupChecklistInput {
    /** The deployment's public address, before it is judged. */
    readonly publicUrl: string | null | undefined
    readonly applications: readonly ProviderApplicationConfiguration[]
    /** Providers whose application comes from the deployment environment. */
    readonly deploymentProviders?: readonly string[]
    readonly connectedChannelCounts?: Readonly<Record<string, number>>
}

function approvalGranted(
    declaration: ProviderSetupDeclaration,
    application: ProviderApplicationConfiguration | null
): boolean {
    // A platform whose grant Postdot cannot see never claims a review state it
    // cannot prove; the checklist states the boundary in words instead.
    if (declaration.approvalSetting === undefined) return true
    if (application === null) return false
    return application.communityManagementEnabled
}

function stateFor({
    declaration,
    configured,
    publicUrl,
    callbackUrl,
    connectedChannelCount,
    application,
}: {
    readonly declaration: ProviderSetupDeclaration
    readonly configured: boolean
    readonly publicUrl: InstallationPublicUrl
    readonly callbackUrl: string | null
    readonly connectedChannelCount: number
    readonly application: ProviderApplicationConfiguration | null
}): ProviderSetupState {
    if (declaration.credential === 'token') {
        // A connected channel is the proof that the platform's app and token
        // work; there is no installation credential to look at.
        return connectedChannelCount > 0 ? 'ready' : 'not_set_up'
    }
    if (!configured) return 'not_set_up'
    if (callbackUrl === null || publicUrl.problem !== null) return 'needs_callback'
    if (declaration.review === 'required' && !approvalGranted(declaration, application)) {
        return 'needs_review'
    }
    return 'ready'
}

/**
 * Reads one checklist per platform that needs an application, from the
 * provider declarations and this installation's saved applications. Studio,
 * the API, MCP and the CLI all render this answer, so a state word cannot
 * differ between them.
 */
export function buildProviderSetupChecklist(
    input: ProviderSetupChecklistInput
): ProviderSetupChecklist {
    const publicUrl = readInstallationPublicUrl(input.publicUrl)
    const active = input.applications.filter(application => application.state === 'active')
    const deploymentProviders = input.deploymentProviders ?? []
    const providers = providerSetupDeclarations.map(declaration => {
        const application =
            active.find(candidate => candidate.providerId === declaration.providerId) ?? null
        const configured =
            application !== null || deploymentProviders.includes(declaration.providerId)
        const callbackUrl =
            declaration.callbackPath === null || publicUrl.value === null
                ? null
                : buildCallbackUrl(publicUrl.value, declaration.callbackPath)
        const connectedChannelCount = input.connectedChannelCounts?.[declaration.providerId] ?? 0
        return {
            providerId: declaration.providerId,
            credential: declaration.credential,
            state: stateFor({
                declaration,
                configured,
                publicUrl,
                callbackUrl,
                connectedChannelCount,
                application,
            }),
            callbackUrl,
            scopes: declaration.scopes,
            review: declaration.review,
            guide: declaration.guide,
            application:
                application === null
                    ? null
                    : {
                          id: application.id,
                          name: application.name,
                          hasClientSecret: application.hasClientSecret,
                      },
            connectedChannelCount,
        }
    })
    return { publicUrl, providers }
}
