import { providerApi } from '@/providers/api'

import { client, unwrap, ApiError, errorFrom } from './api-transport'
import type { ProfileDefinitionIssue } from './api-transport'
import { withCadenceConfirmation } from './cadence-confirmation'
import { lazyClient } from './lazy-client'
import { readReleaseIdentity } from './release-identity'
export { ApiError } from './api-transport'
export type { ProfileDefinitionIssue } from './api-transport'
import {
    createAccessInvitationClient,
    createPostdotClient,
    type EmailSettings,
    type EmailSettingsInput,
    type WebApiRequests,
    type ChannelProfilePreset,
    type ChannelProfilePresets,
    type ProviderAnalyticsItem as ProviderAnalyticsItemContract,
    type MediaUpload,
    type NotificationPreference,
    type ProjectMemberRole,
    type AccessInstanceMembershipUpdate,
    type UserApiKeyCapability,
    type ProviderApplicationInput,
    type ProviderApplicationUpdateInput,
    type PublicationSummaryPage,
    type WorkspaceRole,
    type PublicationComposerDraftResponse,
    type MediaListOptions,
    type ChannelCreationProfile,
    type ChannelPlatformProfile,
    type DraftProfileAdoptionInput,
} from '@postdot/client'

import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

import { formatChannelLifecycleConflict } from './channel-lifecycle-feedback'

export type { MediaImportSource } from '@postdot/client'
export {
    webhookDeliveryEventTypes,
    webhookEventTypes,
    webhookTestEventType,
    type WebhookDeliveryEventType,
    type WebhookEventType,
} from '@postdot/core'
import type { RemoteEditContent, WebhookEventType } from '@postdot/core'
export type PublicationSummary = PublicationSummaryPage['publications'][number]
/** The last decision of a reviewer outside the project: feedback on the post, never an approval. */
export type PublicationClientReview = NonNullable<PublicationSummary['clientReview']>
export type ProviderAnalyticsItem = ProviderAnalyticsItemContract

/** One requested project archive and its download window, as the API reports it. */
export interface ProjectExport {
    readonly id: string
    readonly status: 'queued' | 'running' | 'ready' | 'failed'
    readonly bytes: number | null
    readonly error: string | null
    readonly createdAt: number
    readonly completedAt: number | null
    readonly expiresAt: number
    readonly downloadUrl: string | null
}

/** What an archive import recreated, and what it carried but did not. */
export interface ProjectArchiveImportResult {
    readonly projectId: string
    readonly counts: Readonly<Record<string, number>>
    readonly skipped: readonly string[]
}

export type { PublicationFirstCommentItem, PublicationFirstCommentResponse } from '@postdot/client'

import {
    isPublicationComposerDraftContent,
    type PublicationComposerDraftContent,
} from '@/lib/publication-recovery'

const accessInvitationClient = lazyClient(() =>
    createAccessInvitationClient(window.location.origin)
)
// Civil bucket keys are JSON strings; Eden's automatic Date conversion changes their identity.
const deliveryAnalyticsClient = lazyClient(() =>
    createPostdotClient(window.location.origin, { parseDate: false })
)

export interface Session {
    readonly user: {
        readonly id: string
        readonly name: string
        readonly email: string
        readonly image?: string | null
        readonly twoFactorEnabled?: boolean | null
    }
    readonly session: {
        readonly id: string
    }
}

export interface TwoFactorSignInRedirect {
    readonly twoFactorRedirect: true
    readonly twoFactorMethods?: readonly string[]
}

export type SignInResult = Session | TwoFactorSignInRedirect

export interface SecuritySettings {
    readonly requireTwoFactor: boolean
}

export interface UpdateSettings {
    readonly checkForUpdates: boolean
}

/** The newest stable release the server checked for, or null when it has no answer. */
export interface LatestRelease {
    readonly version: string
    readonly notesUrl: string
    readonly summary: string
}

export interface UpdateStatus {
    readonly latest: LatestRelease | null
}

export interface UsagePulsePreview {
    readonly schemaVersion: 1
    readonly week: string
    readonly nonce: string
    readonly versionFamily: string
    readonly os: string
    readonly databaseKind: string
    readonly deploymentKind: string
    readonly features: {
        readonly email: boolean
        readonly sso: boolean
        readonly assistant: boolean
    }
    readonly labsEnabled: string
    readonly counts: {
        readonly projects: string
        readonly members: string
        readonly publicationsPerWeek: string
        readonly platformKinds: string
    }
}

export interface UsageTelemetrySettings {
    readonly enabled: boolean
    readonly savedEnabled: boolean
    readonly doNotTrack: boolean
    readonly endpointConfigured: boolean
    readonly lastSentAt: number | null
    readonly nextPulseAt: number | null
    readonly lastAttemptAt: number | null
    readonly lastAttemptStatus: 'sent' | 'failed' | 'invalid_pulse' | null
    readonly nextPulse: UsagePulsePreview
}

export type UsageTelemetrySettingsSaved = Omit<UsageTelemetrySettings, 'nextPulse'>

export interface PasskeySummary {
    readonly id: string
    readonly name?: string | null
    readonly createdAt: string | number
    readonly deviceType: string
    readonly backedUp: boolean
    readonly aaguid?: string | null
}

export interface TwoFactorEnableResult {
    readonly totpURI: string
    readonly backupCodes: readonly string[]
}

export type PublicationComposerDraft = Omit<PublicationComposerDraftResponse, 'content'> & {
    readonly content: PublicationComposerDraftContent
}

export interface ChannelCreationOutcome {
    readonly created: boolean
    readonly profileIssues: readonly ProfileDefinitionIssue[]
    readonly profileIssueCount: number
}

export type { ChannelProfilePreset, ChannelProfilePresets }

export type ChannelLifecycleBlocker =
    | 'active_work'
    | 'pending_authorization'
    | 'publications'
    | 'publisher'
    | 'must_be_archived'
    | 'shared'

type UntypedBoundaryPath =
    | `/api/auth/${string}`
    | '/api/account/avatar'
    | `/api/projects/${string}/media/uploads/${string}`

/** Better Auth passthrough and raw binary transfers have separate transport contracts. */
async function requestBoundary<T>(path: UntypedBoundaryPath, init?: RequestInit): Promise<T> {
    const response = await fetch(path, {
        credentials: 'same-origin',
        ...init,
        headers: {
            ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
            ...init?.headers,
        },
    })
    const body = (await response.json().catch(() => null)) as unknown

    if (!response.ok) throw errorFrom(response.status, body)
    return body as T
}

function jsonBody(value: unknown, method: 'POST' | 'PATCH' = 'POST'): RequestInit {
    return { method, body: JSON.stringify(value) }
}

function parsePublicationComposerDraft(
    draft: Omit<PublicationComposerDraft, 'content'> & { readonly content: unknown }
): PublicationComposerDraft {
    const { content } = draft
    if (!isPublicationComposerDraftContent(content)) {
        throw new ApiError(200, 'invalid_response', '')
    }
    return { ...draft, content }
}

export type ProjectAnalytics = Awaited<ReturnType<typeof api.getProjectAnalytics>>

/** Which engagement facts each platform reports, in the shape the provider catalog serves. */
export interface AnalyticsProviderMetrics {
    readonly providers: readonly {
        readonly provider: string
        readonly name: string
        readonly publicationMetrics: readonly {
            readonly role: string
            readonly metricName: string
        }[]
        readonly accountMetrics: readonly {
            readonly role: string
            readonly metricName: string
        }[]
        readonly missingRoles: readonly string[]
    }[]
}
export type TrashedPost = Awaited<ReturnType<typeof api.listTrashedPosts>>['posts'][number]
export type ProjectPolicy = Awaited<ReturnType<typeof api.getProjectPolicy>>
export type AssistantMemory = Awaited<
    ReturnType<typeof api.listAssistantMemories>
>['memories'][number]
export type AssistantMemoryTopic = AssistantMemory['topic']
export type AssistantUsage = Awaited<ReturnType<typeof api.getAssistantUsage>>
export type AssistantBudgets = AssistantUsage['budgets']
export type AssistantBudgetsInput = Parameters<typeof api.saveAssistantBudgets>[0]

export const api = {
    async getProjectAnalytics(
        projectId: string,
        query: WebApiRequests['getProjectAnalytics'] = {}
    ) {
        return unwrap(
            await deliveryAnalyticsClient.api.projects({ projectId }).analytics.get({ query })
        )
    },
    /**
     * Engagement of one project for a period, split by channel with one reading per
     * measured publication, so the page can total it, split it and bucket it into weeks
     * without a second read. `channelId` narrows every number in the answer to that
     * one channel, the way the delivery and top reads already narrow theirs.
     */
    async getProjectEngagement(
        projectId: string,
        query: WebApiRequests['getProjectEngagement'] & {
            readonly channelId?: string
        } = {}
    ) {
        return unwrap(
            await deliveryAnalyticsClient.api.projects({ projectId }).analytics.engagement.get({
                query,
            })
        )
    },
    /** The publications a period did best in, ranked by their strongest shared signal. */
    async listProjectTopPublications(
        projectId: string,
        query: WebApiRequests['listProjectTopPublications'] = {}
    ) {
        return unwrap(
            await deliveryAnalyticsClient.api
                .projects({ projectId })
                .analytics['top-publications'].get({ query })
        )
    },
    /** The weekday x hour response matrix of one channel, with the band it was pooled at. */
    async getChannelBestTimeMatrix(
        projectId: string,
        channelId: string,
        query: WebApiRequests['getChannelBestTimeMatrix'] = {}
    ) {
        return unwrap(
            await deliveryAnalyticsClient.api
                .projects({ projectId })
                .channels({ channelId })
                ['best-time'].matrix.get({ query })
        )
    },
    /** One row per project the caller may see, with only the counts that add. */
    async getWorkspaceAnalytics(
        workspaceId: string,
        query: WebApiRequests['getWorkspaceAnalytics'] = {}
    ) {
        return unwrap(
            await deliveryAnalyticsClient.api.workspaces({ workspaceId }).analytics.get({ query })
        )
    },
    /** Which engagement facts each platform reports, so a dashboard states what it cannot know. */
    async listAnalyticsProviderMetrics(): Promise<AnalyticsProviderMetrics> {
        return unwrap(await client.api.analytics['provider-metrics'].get())
    },
    ...providerApi,
    async getRecoveryStatus() {
        return unwrap(await client.api.recovery.status.get())
    },
    async getRecoveryState() {
        return unwrap(await client.api.settings.recovery.get())
    },
    async resumeAfterRestore(token: string) {
        return unwrap(await client.api.settings.recovery.resume.post({ token, confirm: true }))
    },
    async getEmailSettings() {
        return unwrap(await client.api.settings.email.get())
    },
    async saveEmailSettings(input: EmailSettingsInput) {
        return unwrap(await client.api.settings.email.put(input))
    },
    async getSecuritySettings(): Promise<SecuritySettings> {
        return unwrap(await client.api.settings.security.get())
    },
    async saveSecuritySettings(input: SecuritySettings): Promise<SecuritySettings> {
        return unwrap(await client.api.settings.security.put(input))
    },
    async getUpdateSettings(): Promise<UpdateSettings> {
        return unwrap(await client.api.settings.updates.get())
    },
    async saveUpdateSettings(input: UpdateSettings): Promise<UpdateSettings> {
        return unwrap(await client.api.settings.updates.put(input))
    },
    /** The newest release this server checked for; cached there for half a day. */
    async getUpdateStatus(): Promise<UpdateStatus> {
        return unwrap(await client.api.settings.updates.latest.get())
    },
    async getUsageTelemetrySettings(): Promise<UsageTelemetrySettings> {
        return unwrap(await client.api.settings['usage-telemetry'].get())
    },
    async saveUsageTelemetrySettings(input: {
        enabled: boolean
    }): Promise<UsageTelemetrySettingsSaved> {
        return unwrap(await client.api.settings['usage-telemetry'].put(input))
    },
    /** Releases this person hid from the update notice, newest first. */
    async getUpdateNotice(): Promise<{ readonly dismissedVersions: readonly string[] }> {
        return unwrap(await client.api['update-notice'].get())
    },
    async dismissUpdateNotice(
        dismissedVersion: string
    ): Promise<{ readonly dismissedVersions: readonly string[] }> {
        return unwrap(await client.api['update-notice'].put({ dismissedVersion }))
    },
    /** The step that failed and the server's reply, so the form can say what to change. */
    async testEmailSettings(): Promise<EmailTestOutcome> {
        const result = await client.api.settings.email.test.post()
        if (result.error === null) return { accepted: true }
        const body = (result.error as { value?: unknown }).value
        const failure =
            typeof body === 'object' && body !== null && 'error' in body
                ? (body as { error: { reason?: unknown; serverReply?: unknown } }).error
                : undefined
        if (result.status !== 400 || failure === undefined)
            throw errorFrom(result.status, result.error)
        return {
            accepted: false,
            reason: isEmailTestReason(failure.reason) ? failure.reason : 'unknown',
            ...(typeof failure.serverReply === 'string'
                ? { serverReply: failure.serverReply }
                : {}),
        }
    },
    async getInstanceSetupStatus() {
        return unwrap(await client.api.instance.status.get())
    },

    async bootstrapInstance(input: {
        readonly name: string
        readonly email: string
        readonly password: string
        readonly bootstrapToken?: string
    }) {
        return unwrap(
            await client.api.instance.bootstrap.post(
                {
                    name: input.name,
                    email: input.email,
                    password: input.password,
                },
                input.bootstrapToken !== undefined && input.bootstrapToken.trim().length > 0
                    ? {
                          headers: {
                              'x-postdot-bootstrap-token': input.bootstrapToken.trim(),
                          },
                      }
                    : undefined
            )
        )
    },

    getSession() {
        return requestBoundary<Session | null>('/api/auth/get-session')
    },

    signIn(email: string, password: string) {
        return requestBoundary<SignInResult>(
            '/api/auth/sign-in/email',
            jsonBody({ email, password })
        )
    },

    enableTwoFactor(password: string) {
        return requestBoundary<TwoFactorEnableResult>(
            '/api/auth/two-factor/enable',
            jsonBody({ password })
        )
    },

    verifyTwoFactorCode(code: string, options: { readonly trustDevice?: boolean } = {}) {
        return requestBoundary<Session>(
            '/api/auth/two-factor/verify-totp',
            jsonBody({
                code: code.trim(),
                ...(options.trustDevice === true ? { trustDevice: true } : {}),
            })
        )
    },

    verifyTwoFactorBackupCode(code: string, options: { readonly trustDevice?: boolean } = {}) {
        return requestBoundary<Session>(
            '/api/auth/two-factor/verify-backup-code',
            jsonBody({
                code: code.trim(),
                ...(options.trustDevice === true ? { trustDevice: true } : {}),
            })
        )
    },

    generateTwoFactorBackupCodes(password: string) {
        return requestBoundary<{ readonly backupCodes: readonly string[] }>(
            '/api/auth/two-factor/generate-backup-codes',
            jsonBody({ password })
        )
    },

    disableTwoFactor(password: string) {
        return requestBoundary<{ readonly status: boolean }>(
            '/api/auth/two-factor/disable',
            jsonBody({ password })
        )
    },

    listPasskeys() {
        return requestBoundary<readonly PasskeySummary[]>('/api/auth/passkey/list-user-passkeys')
    },

    /** Runs the browser's passkey creation, then stores the new passkey under `name`. */
    async addPasskey(name: string) {
        const { startRegistration } = await import('@simplewebauthn/browser')
        const optionsJSON = await requestBoundary<
            Parameters<typeof startRegistration>[0]['optionsJSON']
        >(`/api/auth/passkey/generate-register-options?name=${encodeURIComponent(name)}`)
        const { clientExtensionResults: _extensions, ...response } = await startRegistration({
            optionsJSON,
        })
        return requestBoundary<PasskeySummary>(
            '/api/auth/passkey/verify-registration',
            jsonBody({ response, name })
        )
    },

    renamePasskey(id: string, name: string) {
        return requestBoundary<{ readonly passkey: PasskeySummary }>(
            '/api/auth/passkey/update-passkey',
            jsonBody({ id, name })
        )
    },

    deletePasskey(id: string) {
        return requestBoundary<{ readonly status: boolean }>(
            '/api/auth/passkey/delete-passkey',
            jsonBody({ id })
        )
    },

    /** Starts sign-in with the installation's identity provider; returns where to go. */
    async startSingleSignOn(input: {
        readonly providerId: string
        readonly callbackURL: string
        readonly errorCallbackURL: string
    }) {
        return requestBoundary<{ readonly url: string; readonly redirect: boolean }>(
            '/api/auth/sign-in/social',
            jsonBody({
                provider: input.providerId,
                callbackURL: input.callbackURL,
                errorCallbackURL: input.errorCallbackURL,
            })
        )
    },

    async runDiagnosticChecks() {
        return unwrap(await client.api.diagnostics.checks.post())
    },

    async listDiagnosticProblems(query: { readonly limit?: number; readonly before?: string }) {
        return unwrap(await client.api.diagnostics.problems.get({ query }))
    },

    async getDiagnosticReport(): Promise<string> {
        return unwrap(await client.api.diagnostics.report.get())
    },

    async getAssistantSettings() {
        return unwrap(await client.api.settings.assistant.get())
    },

    async saveAssistantSettings(
        input: Parameters<(typeof client.api.settings)['assistant']['put']>[0]
    ) {
        return unwrap(await client.api.settings.assistant.put(input))
    },

    async listAssistantConnections() {
        return unwrap(await client.api.settings.assistant.connections.get())
    },

    async createAssistantConnection(
        input: Parameters<(typeof client.api.settings)['assistant']['connections']['post']>[0]
    ) {
        return unwrap(await client.api.settings.assistant.connections.post(input))
    },

    async updateAssistantConnection(
        id: string,
        input: Parameters<
            ReturnType<(typeof client.api.settings)['assistant']['connections']>['put']
        >[0]
    ) {
        return unwrap(await client.api.settings.assistant.connections({ id }).put(input))
    },

    async deleteAssistantConnection(id: string) {
        return unwrap(await client.api.settings.assistant.connections({ id }).delete())
    },

    async testAssistantConnection(
        input: Parameters<
            (typeof client.api.settings)['assistant']['connections']['test']['post']
        >[0]
    ) {
        return unwrap(await client.api.settings.assistant.connections.test.post(input))
    },

    async listAssistantModels(
        provider: 'openai-compatible' | 'openai' | 'anthropic' | 'google' | 'openrouter'
    ) {
        return unwrap(await client.api.settings.assistant.models.get({ query: { provider } }))
    },

    async getTranscriptionSettings() {
        return unwrap(await client.api.settings.assistant.transcription.get())
    },

    async saveTranscriptionSettings(
        input: Parameters<(typeof client.api.settings)['assistant']['transcription']['put']>[0]
    ) {
        return unwrap(await client.api.settings.assistant.transcription.put(input))
    },

    async testTranscriptionSettings(
        input: Parameters<
            (typeof client.api.settings)['assistant']['transcription']['test']['post']
        >[0]
    ) {
        return unwrap(await client.api.settings.assistant.transcription.test.post(input))
    },

    async getWebSearchSettings() {
        return unwrap(await client.api.settings.assistant['web-search'].get())
    },

    async getComposerAssistSettings() {
        return unwrap(await client.api.settings['composer-assist'].get())
    },

    async saveComposerAssistSettings(input: { readonly enabled: boolean }) {
        return unwrap(await client.api.settings['composer-assist'].put(input))
    },

    async saveWebSearchSettings(
        input: Parameters<(typeof client.api.settings)['assistant']['web-search']['put']>[0]
    ) {
        return unwrap(await client.api.settings.assistant['web-search'].put(input))
    },

    async testWebSearchSettings(
        input: Parameters<
            (typeof client.api.settings)['assistant']['web-search']['test']['post']
        >[0]
    ) {
        return unwrap(await client.api.settings.assistant['web-search'].test.post(input))
    },

    // Assistant memory (ADR-106): the person's own preferences.
    async listAssistantMemories(project?: string) {
        return unwrap(
            await client.api.assistant.memories.get({
                query: project === undefined ? {} : { project },
            })
        )
    },

    async saveAssistantMemory(
        input: Parameters<(typeof client.api.assistant)['memories']['post']>[0]
    ) {
        return unwrap(await client.api.assistant.memories.post(input))
    },

    async updateAssistantMemory(
        memoryId: string,
        input: Parameters<ReturnType<(typeof client.api.assistant)['memories']>['patch']>[0]
    ) {
        return unwrap(await client.api.assistant.memories({ memoryId }).patch(input))
    },

    async deleteAssistantMemory(memoryId: string) {
        return unwrap(await client.api.assistant.memories({ memoryId }).delete())
    },

    async clearAssistantMemories() {
        return unwrap(
            await client.api.assistant.memories.delete(undefined, { query: { confirm: 'true' } })
        )
    },

    async getAssistantMemorySettings() {
        return unwrap(await client.api.assistant['memory-settings'].get())
    },

    async saveAssistantMemorySettings(enabled: boolean) {
        return unwrap(await client.api.assistant['memory-settings'].put({ enabled }))
    },

    async listAssistantMemoryCounts() {
        return unwrap(await client.api.settings.assistant.memories.get())
    },

    // Assistant token usage and budgets (ADR-105 Phase 2): this month's totals
    // per installation and per person, the caps, and the automations pause.
    async getAssistantUsage() {
        return unwrap(await client.api.settings.assistant.usage.get())
    },

    async saveAssistantBudgets(
        input: Parameters<(typeof client.api.settings)['assistant']['usage']['budgets']['put']>[0]
    ) {
        return unwrap(await client.api.settings.assistant.usage.budgets.put(input))
    },

    async eraseAssistantMemories(userId?: string) {
        return unwrap(
            await client.api.settings.assistant.memories.delete(undefined, {
                query: { confirm: 'true', ...(userId === undefined ? {} : { userId }) },
            })
        )
    },

    async getSingleSignOnSettings() {
        return unwrap(await client.api.settings['single-sign-on'].get())
    },

    async saveSingleSignOnSettings(
        input: Parameters<(typeof client.api.settings)['single-sign-on']['put']>[0]
    ) {
        return unwrap(await client.api.settings['single-sign-on'].put(input))
    },

    /** Signs in with a passkey; a passkey counts as both factors. */
    async signInWithPasskey() {
        const { startAuthentication } = await import('@simplewebauthn/browser')
        const optionsJSON = await requestBoundary<
            Parameters<typeof startAuthentication>[0]['optionsJSON']
        >('/api/auth/passkey/generate-authenticate-options')
        const { clientExtensionResults: _extensions, ...response } = await startAuthentication({
            optionsJSON,
        })
        return requestBoundary<Session>(
            '/api/auth/passkey/verify-authentication',
            jsonBody({ response })
        )
    },

    signUp(name: string, email: string, password: string) {
        return requestBoundary<Session>(
            '/api/auth/sign-up/email',
            jsonBody({ name, email, password })
        )
    },

    sendAccountEmailVerification(email: string) {
        return requestBoundary<{ status: boolean }>(
            '/api/auth/send-verification-email',
            jsonBody({ email, callbackURL: window.location.href })
        )
    },

    requestPasswordReset(email: string, redirectTo: string) {
        return requestBoundary<{ status: boolean }>(
            '/api/auth/request-password-reset',
            jsonBody({ email, redirectTo })
        )
    },

    resetPassword(token: string, newPassword: string) {
        return requestBoundary<{ status: boolean }>(
            '/api/auth/reset-password',
            jsonBody({ token, newPassword })
        )
    },

    updateProfile(name: string) {
        return requestBoundary('/api/auth/update-user', jsonBody({ name: name.trim() }))
    },

    changePassword(currentPassword: string, newPassword: string) {
        return requestBoundary(
            '/api/auth/change-password',
            jsonBody({ currentPassword, newPassword, revokeOtherSessions: true })
        )
    },

    uploadAvatar(file: File) {
        return requestBoundary<{ image: string }>('/api/account/avatar', {
            method: 'POST',
            body: file,
            headers: { 'content-type': file.type || 'application/octet-stream' },
        })
    },

    async removeAvatar() {
        return unwrap(await client.api.account.avatar.delete())
    },

    signOut() {
        return requestBoundary('/api/auth/sign-out', jsonBody({}))
    },

    async listProviderApplications() {
        return unwrap(await client.api.settings['provider-applications'].get())
    },

    async getProviderSetupChecklist() {
        return unwrap(await client.api.settings['provider-setup'].get())
    },

    async testProviderSetup(provider: string) {
        return unwrap(
            await client.api.settings['provider-setup']({ provider: provider }).test.post()
        )
    },

    async listChannelProfilePresets() {
        return unwrap(await client.api['channel-profile-presets'].get())
    },

    async createProviderApplication(input: ProviderApplicationInput) {
        return unwrap(await client.api.settings['provider-applications'].post(input))
    },

    async updateProviderApplication(applicationId: string, input: ProviderApplicationUpdateInput) {
        return unwrap(
            await client.api.settings['provider-applications']({ applicationId }).patch(input)
        )
    },

    async getProviderApplicationUsage(applicationId: string) {
        return unwrap(
            await client.api.settings['provider-applications']({ applicationId }).usage.get()
        )
    },

    async listResourceRetirements() {
        return unwrap(await client.api['resource-removals'].get())
    },
    async getProjectLifecycleState(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).lifecycle.state.get())
    },
    async getResourceImpact(kind: 'project' | 'workspace', id: string) {
        return kind === 'project'
            ? unwrap(await client.api.projects({ projectId: id }).lifecycle.get())
            : unwrap(await client.api.workspaces({ workspaceId: id }).lifecycle.get())
    },
    async changeResource(
        kind: 'project' | 'workspace',
        id: string,
        action: 'archive' | 'restore' | 'delete',
        input: {
            fingerprint: string
            cancelPending?: boolean
            confirmName?: string
            acknowledgeUncertain?: boolean
            replacementWorkspaceId?: string
        }
    ) {
        const resource =
            kind === 'project'
                ? client.api.projects({ projectId: id }).lifecycle
                : client.api.workspaces({ workspaceId: id }).lifecycle
        if (action === 'delete') return unwrap(await resource.delete(input))
        if (action === 'archive') return unwrap(await resource.archive.post(input))
        return unwrap(await resource.restore.post(input))
    },

    async getReleaseInfo() {
        return readReleaseIdentity(
            unwrap(await client.api.version.get({ fetch: { cache: 'no-store' } }))
        )
    },

    async getInstanceAccess() {
        return unwrap(await client.api.access.get())
    },

    async listAccessMembers() {
        return unwrap(await client.api.access.members.get())
    },

    async updateAccessMember(userId: string, input: AccessInstanceMembershipUpdate) {
        return unwrap(await client.api.access.members({ userId }).patch(input))
    },

    async listAccessInvitations() {
        return unwrap(await client.api.access.invitations.get())
    },

    async createAccessInvitation(targetEmail: string) {
        return unwrap(await client.api.access.invitations.post({ targetEmail }))
    },

    async getAccessInvitationPreview(token: string) {
        return unwrap(await accessInvitationClient.preview(token))
    },

    async revokeAccessInvitation(invitationId: string) {
        return unwrap(await accessInvitationClient.revoke(invitationId))
    },

    async acceptAccessInvitation(token: string) {
        return unwrap(await client.api.access.invitations.accept.post({ token }))
    },

    async search(query: string, projectId?: string, kind?: 'person' | 'content') {
        const result = await client.api.search.get({
            query: { q: query, projectId, kind },
        })
        return unwrap(result)
    },

    async listProjects(includeArchived = false) {
        return unwrap(await client.api.projects.get({ query: { includeArchived } }))
    },

    async createProject(name: string, timeZone?: string, workspaceId?: string) {
        return unwrap(
            await client.api.projects.post({
                name,
                ...(timeZone === undefined ? {} : { timeZone }),
                ...(workspaceId === undefined ? {} : { workspaceId }),
            })
        )
    },

    async updateProjectTimeZone(projectId: string, timeZone: string) {
        return unwrap(await client.api.projects({ projectId }).patch({ timeZone }))
    },

    async listCategories(options: WebApiRequests['listCategories'] = {}) {
        return unwrap(await client.api.categories.get({ query: options }))
    },

    async setProjectPrimaryCategory(projectId: string, categoryId: string | null) {
        return unwrap(await client.api.projects({ projectId }).category.patch({ categoryId }))
    },

    async listWorkspaceClients(workspaceId: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).clients.get())
    },

    async createWorkspaceClient(workspaceId: string, name: string, color?: number | null) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).clients.post({
                name,
                ...(color === undefined ? {} : { color }),
            })
        )
    },

    async updateWorkspaceClient(
        workspaceId: string,
        clientId: string,
        values: { name?: string; color?: number | null }
    ) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).clients({ clientId }).patch(values)
        )
    },

    async deleteWorkspaceClient(workspaceId: string, clientId: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).clients({ clientId }).delete())
    },

    async setProjectClient(projectId: string, clientId: string | null) {
        return unwrap(await client.api.projects({ projectId }).client.patch({ clientId }))
    },

    async listProjectShareLinks(projectId: string) {
        return unwrap(await client.api.projects({ projectId })['share-links'].get())
    },

    async createProjectShareLink(
        projectId: string,
        body: WebApiRequests['createProjectShareLink']
    ) {
        return unwrap(await client.api.projects({ projectId })['share-links'].post(body))
    },

    async revokeProjectShareLink(projectId: string, shareLinkId: string) {
        return unwrap(
            await client.api.projects({ projectId })['share-links']({ shareLinkId }).delete()
        )
    },

    async getProjectMarketing(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).marketing.get())
    },

    async setProjectMarketing(projectId: string, enabled: boolean) {
        return unwrap(await client.api.projects({ projectId }).marketing.patch({ enabled }))
    },

    async listCampaigns(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).campaigns.get())
    },

    async createCampaign(
        projectId: string,
        body: {
            name: string
            color?: string | null
            startsAt?: number | null
            endsAt?: number | null
        }
    ) {
        return unwrap(await client.api.projects({ projectId }).campaigns.post(body))
    },

    async updateCampaign(
        projectId: string,
        campaignId: string,
        body: {
            name?: string
            color?: string | null
            startsAt?: number | null
            endsAt?: number | null
        }
    ) {
        return unwrap(
            await client.api.projects({ projectId }).campaigns({ campaignId }).patch(body)
        )
    },

    async deleteCampaign(projectId: string, campaignId: string) {
        return unwrap(await client.api.projects({ projectId }).campaigns({ campaignId }).delete())
    },

    async getPostMarketing(projectId: string, postId: string) {
        return unwrap(await client.api.projects({ projectId }).posts({ postId }).marketing.get())
    },

    async setPostMarketing(
        projectId: string,
        postId: string,
        body: { campaignId: string | null; utmOptOut: boolean }
    ) {
        return unwrap(
            await client.api.projects({ projectId }).posts({ postId }).marketing.patch(body)
        )
    },

    async previewTrackedUrl(
        projectId: string,
        body: { channelId: string; url: string; postId?: string }
    ) {
        return unwrap(await client.api.projects({ projectId })['utm-preview'].post(body))
    },

    async listClientShareLinks(workspaceId: string, clientId: string) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).clients({ clientId })['share-links'].get()
        )
    },

    async createClientShareLink(
        workspaceId: string,
        clientId: string,
        body: WebApiRequests['createClientShareLink']
    ) {
        return unwrap(
            await client.api
                .workspaces({ workspaceId })
                .clients({ clientId })
                ['share-links'].post(body)
        )
    },

    async revokeClientShareLink(workspaceId: string, clientId: string, shareLinkId: string) {
        return unwrap(
            await client.api
                .workspaces({ workspaceId })
                .clients({ clientId })
                ['share-links']({ shareLinkId })
                .delete()
        )
    },

    async listProjectTags(projectId: string, options: WebApiRequests['listProjectTags'] = {}) {
        return unwrap(await client.api.projects({ projectId }).tags.get({ query: options }))
    },

    async createProjectTag(projectId: string, name: string) {
        return unwrap(await client.api.projects({ projectId }).tags.post({ name }))
    },

    async renameProjectTag(projectId: string, tagId: string, name: string) {
        return unwrap(await client.api.projects({ projectId }).tags({ tagId }).patch({ name }))
    },

    async archiveProjectTag(projectId: string, tagId: string) {
        return unwrap(await client.api.projects({ projectId }).tags({ tagId }).archive.post())
    },

    async restoreProjectTag(projectId: string, tagId: string) {
        return unwrap(await client.api.projects({ projectId }).tags({ tagId }).restore.post())
    },

    async getPublicationReplies(projectId: string, publicationId: string, before?: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .comments.replies.get({ query: { before } })
        )
    },
    async sendPublicationReply(
        projectId: string,
        publicationId: string,
        body: WebApiRequests['sendPublicationReply']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .comments.replies.post(body)
        )
    },
    async getPublicationComments(projectId: string, publicationId: string) {
        return unwrap(
            await client.api.projects({ projectId }).publications({ publicationId }).comments.get()
        )
    },

    async refreshPublicationComments(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .comments.refresh.post({})
        )
    },

    /** Every comment of a project, newest first, with reply state and counts. */
    async listProjectInbox(
        projectId: string,
        query: WebApiRequests['listProjectInboxComments'] = {}
    ) {
        return unwrap(await client.api.projects({ projectId }).inbox.get({ query }))
    },

    /**
     * The prepared first comment of one native publication, through the typed
     * first-comment route.
     */
    async getPublicationFirstComment(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['first-comment'].get()
        )
    },

    async savePublicationFirstComment(
        projectId: string,
        publicationId: string,
        body: WebApiRequests['savePublicationFirstComment']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['first-comment'].put(body)
        )
    },

    async cancelPublicationFirstComment(
        projectId: string,
        publicationId: string,
        body: WebApiRequests['cancelPublicationFirstComment']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['first-comment'].cancel.post(body)
        )
    },

    async listPublicationTags(
        projectId: string,
        publicationId: string,
        options: WebApiRequests['listPublicationTags'] = {}
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .tags.get({ query: options })
        )
    },

    async replacePublicationTags(
        projectId: string,
        publicationId: string,
        tagIds: readonly string[]
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .tags.put({ tagIds: [...tagIds] })
        )
    },

    async listUserApiKeys() {
        return unwrap(await client.api['api-keys'].get())
    },

    async createUserApiKey(
        name: string | undefined,
        projectIds: readonly string[] | null,
        expiresAt?: number | null,
        actionAccess?: readonly UserApiKeyCapability[] | null,
        quickStart?: { readonly agent: string }
    ) {
        return unwrap(
            await client.api['api-keys'].post({
                ...(name === undefined ? {} : { name }),
                projectIds: projectIds === null ? null : [...projectIds],
                actionAccess: actionAccess == null ? null : [...actionAccess],
                ...(expiresAt === undefined ? {} : { expiresAt }),
                ...(quickStart === undefined
                    ? {}
                    : { origin: 'quick-start' as const, agent: quickStart.agent }),
            })
        )
    },

    async getAgentOnboarding() {
        return unwrap(await client.api['agent-onboarding'].get())
    },

    async setAgentOnboardingDismissal(dismissed: boolean) {
        return unwrap(await client.api['agent-onboarding'].put({ dismissed }))
    },

    async getOAuthConsentRequest(requestId: string) {
        return unwrap(await client.api.oauth.authorize({ requestId }).get())
    },

    async approveOAuthConsent(
        requestId: string,
        input: { readonly projectIds: readonly string[]; readonly capabilities: readonly string[] }
    ) {
        return unwrap(
            await client.api.oauth.authorize({ requestId }).approve.post({
                projectIds: [...input.projectIds],
                capabilities: [...input.capabilities],
            })
        )
    },

    async denyOAuthConsent(requestId: string) {
        return unwrap(await client.api.oauth.authorize({ requestId }).deny.post())
    },

    async getOAuthDeviceRequest(userCode: string) {
        return unwrap(await client.api.oauth.device({ userCode }).get())
    },

    async approveOAuthDevice(
        userCode: string,
        input: { readonly projectIds: readonly string[]; readonly capabilities: readonly string[] }
    ) {
        return unwrap(
            await client.api.oauth.device({ userCode }).approve.post({
                projectIds: [...input.projectIds],
                capabilities: [...input.capabilities],
            })
        )
    },

    async denyOAuthDevice(userCode: string) {
        return unwrap(await client.api.oauth.device({ userCode }).deny.post())
    },

    async listOAuthGrants() {
        return unwrap(await client.api.oauth.grants.get())
    },

    async revokeOAuthGrant(grantId: string) {
        return unwrap(await client.api.oauth.grants({ grantId }).delete())
    },

    async getProjectOverviews() {
        return unwrap(await client.api['project-overviews'].get())
    },

    async getOnboardingChecklist(workspaceId?: string | null) {
        return unwrap(
            workspaceId
                ? await client.api['onboarding-checklist'].get({ query: { workspaceId } })
                : await client.api['onboarding-checklist'].get()
        )
    },

    async setOnboardingChecklistDismissal(dismissed: boolean, workspaceId?: string | null) {
        return unwrap(
            workspaceId
                ? await client.api['onboarding-checklist'].put(
                      { dismissed },
                      { query: { workspaceId } }
                  )
                : await client.api['onboarding-checklist'].put({ dismissed })
        )
    },

    async updateUserApiKey(keyId: string, input: WebApiRequests['updateUserApiKey']) {
        const { projectIds, actionAccess, ...rest } = input
        return unwrap(
            await client.api['api-keys']({ keyId }).patch({
                ...rest,
                ...(projectIds === undefined
                    ? {}
                    : { projectIds: projectIds === null ? null : [...projectIds] }),
                ...(actionAccess === undefined
                    ? {}
                    : {
                          actionAccess: actionAccess === null ? null : [...actionAccess],
                      }),
            })
        )
    },

    async revokeUserApiKey(keyId: string) {
        return unwrap(await client.api['api-keys']({ keyId }).delete())
    },

    async listProjectMembers(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).members.get())
    },

    async getProjectMembership(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).membership.get())
    },

    async listWorkspaces(includeArchived = false) {
        return unwrap(await client.api.workspaces.get({ query: { includeArchived } }))
    },

    async createWorkspace(name: string) {
        return unwrap(await client.api.workspaces.post({ name }))
    },

    async getWorkspace(workspaceId: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).get())
    },

    async updateWorkspaceMemberRole(
        workspaceId: string,
        memberId: string,
        role: Exclude<WorkspaceRole, 'owner'>
    ) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).members({ memberId }).patch({ role })
        )
    },

    async removeWorkspaceMember(workspaceId: string, memberId: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).members({ memberId }).delete())
    },

    async createWorkspaceTeam(workspaceId: string, name: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).teams.post({ name }))
    },

    async renameWorkspaceTeam(workspaceId: string, teamId: string, name: string) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).teams({ teamId }).patch({ name })
        )
    },

    async deleteWorkspaceTeam(workspaceId: string, teamId: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).teams({ teamId }).delete())
    },

    async listWorkspaceTeamMembers(workspaceId: string, teamId: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).teams({ teamId }).members.get())
    },

    async addWorkspaceTeamMember(workspaceId: string, teamId: string, userId: string) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).teams({ teamId }).members.post({ userId })
        )
    },

    async removeWorkspaceTeamMember(workspaceId: string, teamId: string, userId: string) {
        return unwrap(
            await client.api
                .workspaces({ workspaceId })
                .teams({ teamId })
                .members({ userId })
                .delete()
        )
    },

    async listWorkspaceInvitations(workspaceId: string) {
        return unwrap(await client.api.workspaces({ workspaceId }).invitations.get())
    },

    async createWorkspaceInvitation(workspaceId: string, email: string, teamId: string) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).invitations.post({ email, teamId })
        )
    },

    async cancelWorkspaceInvitation(workspaceId: string, invitationId: string) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).invitations({ invitationId }).delete()
        )
    },

    async listProjectUserGrants(projectId: string) {
        return unwrap(await client.api.projects({ projectId })['user-grants'].get())
    },

    async createProjectUserGrant(
        projectId: string,
        userId: string,
        role: Exclude<ProjectMemberRole, 'owner'>
    ) {
        return unwrap(
            await client.api.projects({ projectId })['user-grants'].post({ userId, role })
        )
    },

    async updateProjectUserGrant(
        projectId: string,
        userId: string,
        role: Exclude<ProjectMemberRole, 'owner'>,
        approval: { readonly canApprove?: boolean; readonly requiresApproval?: boolean } = {}
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                ['user-grants']({ userId })
                .patch({
                    role,
                    ...(approval.canApprove === undefined
                        ? {}
                        : { canApprove: approval.canApprove }),
                    ...(approval.requiresApproval === undefined
                        ? {}
                        : { requiresApproval: approval.requiresApproval }),
                })
        )
    },

    async removeProjectUserGrant(projectId: string, userId: string) {
        return unwrap(await client.api.projects({ projectId })['user-grants']({ userId }).delete())
    },

    async listProjectTeamGrants(projectId: string) {
        return unwrap(await client.api.projects({ projectId })['team-grants'].get())
    },

    async createProjectTeamGrant(
        projectId: string,
        teamId: string,
        role: Exclude<ProjectMemberRole, 'owner'>
    ) {
        return unwrap(
            await client.api.projects({ projectId })['team-grants'].post({ teamId, role })
        )
    },

    async updateProjectTeamGrant(
        projectId: string,
        teamId: string,
        role: Exclude<ProjectMemberRole, 'owner'>
    ) {
        return unwrap(
            await client.api.projects({ projectId })['team-grants']({ teamId }).patch({ role })
        )
    },

    async removeProjectTeamGrant(projectId: string, teamId: string) {
        return unwrap(await client.api.projects({ projectId })['team-grants']({ teamId }).delete())
    },

    async listProjectInvitations(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).invitations.get())
    },

    async createProjectInvitation(
        projectId: string,
        email: string,
        role: Exclude<ProjectMemberRole, 'owner'>
    ) {
        return unwrap(await client.api.projects({ projectId }).invitations.post({ email, role }))
    },

    async cancelProjectInvitation(projectId: string, invitationId: string) {
        return unwrap(
            await client.api.projects({ projectId }).invitations({ invitationId }).delete()
        )
    },

    async resendProjectInvitation(projectId: string, invitationId: string) {
        return unwrap(
            await client.api.projects({ projectId }).invitations({ invitationId }).resend.post()
        )
    },

    async updateProjectMember(
        projectId: string,
        memberId: string,
        role: Exclude<ProjectMemberRole, 'owner'>
    ) {
        return unwrap(
            await client.api.projects({ projectId }).members({ memberId }).patch({ role })
        )
    },

    async removeProjectMember(projectId: string, memberId: string) {
        return unwrap(await client.api.projects({ projectId }).members({ memberId }).delete())
    },

    async acceptOrganizationInvitation(invitationId: string) {
        return requestBoundary(
            '/api/auth/organization/accept-invitation',
            jsonBody({ invitationId })
        )
    },

    async acceptProjectInvitation(invitationId: string) {
        return this.acceptOrganizationInvitation(invitationId)
    },

    async listChannels(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).channels.get())
    },

    async listMedia(projectId: string, options: MediaListOptions = {}) {
        return unwrap(await client.api.projects({ projectId }).media.get({ query: options }))
    },

    async getMediaUploadPolicy(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).media['upload-policy'].get())
    },

    async getMediaImportSources(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).media.sources.get())
    },

    async getMedia(projectId: string, assetId: string, options?: { signal?: AbortSignal }) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .media({ assetId })
                .get({ fetch: { signal: options?.signal } })
        )
    },

    async getProjectMediaRetention(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).media.retention.get())
    },

    async setProjectMediaRetention(projectId: string, videoRetentionDays: number | null) {
        return unwrap(
            await client.api.projects({ projectId }).media.retention.put({ videoRetentionDays })
        )
    },

    async getVideoRetention(projectId: string, assetId: string) {
        return unwrap(await client.api.projects({ projectId }).media({ assetId }).retention.get())
    },

    async setVideoRetention(projectId: string, assetId: string, temporary: boolean) {
        return unwrap(
            await client.api.projects({ projectId }).media({ assetId }).retention.put({ temporary })
        )
    },

    async getMediaUsage(projectId: string, assetId: string) {
        return unwrap(await client.api.projects({ projectId }).media({ assetId }).usage.get())
    },

    async deleteMedia(projectId: string, assetId: string) {
        return unwrap(await client.api.projects({ projectId }).media({ assetId }).delete())
    },

    async permanentlyDeleteMedia(projectId: string, assetId: string) {
        const response = unwrap(
            await client.api.projects({ projectId }).media({ assetId }).permanent.post()
        )
        return response.status
    },

    async restoreMedia(projectId: string, assetId: string) {
        unwrap(await client.api.projects({ projectId }).media({ assetId }).restore.post())
    },

    async deleteMediaBatch(projectId: string, assetIds: readonly string[]) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .media['deletion-requests'].post({ assetIds: [...assetIds] })
        )
    },

    async reserveMediaUpload(
        projectId: string,
        input: WebApiRequests['reserveMediaUpload'],
        options?: { signal?: AbortSignal }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .media.uploads.post(input, { fetch: { signal: options?.signal } })
        )
    },

    async importMediaFromUrl(projectId: string, url: string) {
        return unwrap(await client.api.projects({ projectId }).media.imports.url.post({ url }))
    },

    async uploadMedia(
        projectId: string,
        intentId: string,
        file: Blob,
        options?: { signal?: AbortSignal }
    ) {
        return requestBoundary<MediaUpload>(
            `/api/projects/${encodeURIComponent(projectId)}/media/uploads/${encodeURIComponent(intentId)}`,
            {
                method: 'PUT',
                signal: options?.signal,
                body: file,
                headers: {
                    'content-type': file.type || 'application/octet-stream',
                },
            }
        )
    },

    async finalizeMediaUpload(
        projectId: string,
        intentId: string,
        options?: { signal?: AbortSignal }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .media.uploads({ intentId })
                .finalize.post(undefined, { fetch: { signal: options?.signal } })
        )
    },

    mediaContentUrl(projectId: string, assetId: string, variant?: 'thumbnail' | 'preview'): string {
        return `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(assetId)}/content${variant === undefined ? '' : `?variant=${variant}`}`
    },

    async listWebhooks(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).webhooks.get())
    },

    async createWebhook(projectId: string, input: { url: string; events: WebhookEventType[] }) {
        return unwrap(await client.api.projects({ projectId }).webhooks.post(input))
    },

    async pauseWebhook(projectId: string, webhookId: string) {
        return unwrap(await client.api.projects({ projectId }).webhooks({ webhookId }).pause.post())
    },

    async resumeWebhook(projectId: string, webhookId: string) {
        return unwrap(
            await client.api.projects({ projectId }).webhooks({ webhookId }).resume.post()
        )
    },

    async rotateWebhookSecret(projectId: string, webhookId: string) {
        return unwrap(
            await client.api.projects({ projectId }).webhooks({ webhookId })['rotate-secret'].post()
        )
    },

    async deleteWebhook(projectId: string, webhookId: string) {
        return unwrap(await client.api.projects({ projectId }).webhooks({ webhookId }).delete())
    },

    async listWebhookDeliveries(projectId: string, webhookId: string) {
        return unwrap(
            await client.api.projects({ projectId }).webhooks({ webhookId }).deliveries.get()
        )
    },

    async testWebhook(projectId: string, webhookId: string) {
        return unwrap(await client.api.projects({ projectId }).webhooks({ webhookId }).test.post())
    },

    async redeliverWebhookEvent(projectId: string, webhookId: string, deliveryId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .webhooks({ webhookId })
                .deliveries({ deliveryId })
                .redeliver.post()
        )
    },

    async listProjectFeeds(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).feeds.get())
    },

    async createProjectFeed(projectId: string, input: { url: string; title?: string | null }) {
        return unwrap(await client.api.projects({ projectId }).feeds.post(input))
    },

    async updateProjectFeed(
        projectId: string,
        feedId: string,
        input: { title?: string | null; enabled?: boolean }
    ) {
        return unwrap(await client.api.projects({ projectId }).feeds({ feedId }).patch(input))
    },

    async deleteProjectFeed(projectId: string, feedId: string) {
        return unwrap(await client.api.projects({ projectId }).feeds({ feedId }).delete())
    },

    async saveProjectFeedSettings(projectId: string, enabled: boolean) {
        return unwrap(await client.api.projects({ projectId }).feeds.settings.put({ enabled }))
    },

    async getChannelProfileState(projectId: string, channelId: string) {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId }).profile.get()
        )
    },

    async saveChannelProfileDraft(
        projectId: string,
        channelId: string,
        profile: Record<string, unknown>,
        expectedRevision?: number
    ) {
        const body = expectedRevision === undefined ? { profile } : { profile, expectedRevision }
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                ['profile-drafts'].post(body)
        )
    },

    async previewChannelProfileActivation(
        projectId: string,
        channelId: string,
        profileVersionId: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                ['profile-drafts']({ profileVersionId })
                .preview.post()
        )
    },

    async activateChannelProfile(
        projectId: string,
        channelId: string,
        profileVersionId: string,
        expectedRevision?: number
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                ['profile-drafts']({ profileVersionId })
                .activate.post(expectedRevision === undefined ? {} : { expectedRevision })
        )
    },

    async listPublisherConnections(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).publishers.get())
    },

    async listNotifications(projectId: string, options: WebApiRequests['listNotifications'] = {}) {
        return unwrap(
            await client.api.projects({ projectId }).notifications.get({ query: options })
        )
    },

    async listUserNotifications(
        projectId: string | null,
        options: WebApiRequests['listUserNotifications'] = {}
    ) {
        return unwrap(
            await client.api.notifications.get({
                query: {
                    ...options,
                    ...(projectId === null ? {} : { projectId }),
                },
            })
        )
    },

    async markNotificationRead(projectId: string, notificationId: string) {
        return unwrap(
            await client.api.projects({ projectId }).notifications({ notificationId }).read.post()
        )
    },

    async archiveNotification(projectId: string, notificationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .notifications({ notificationId })
                .archive.post()
        )
    },

    async markUserNotificationRead(notificationId: string) {
        return unwrap(await client.api.notifications({ notificationId }).read.post())
    },

    async archiveUserNotification(notificationId: string) {
        return unwrap(await client.api.notifications({ notificationId }).archive.post())
    },

    async listNotificationPreferences(projectId: string) {
        return unwrap(await client.api.projects({ projectId })['notification-preferences'].get())
    },

    async updateNotificationPreference(
        projectId: string,
        kind: NotificationPreference['kind'],
        inAppEnabled: boolean
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                ['notification-preferences']({ kind })
                .patch({ inAppEnabled })
        )
    },

    async getProjectEmailAlerts(projectId: string) {
        return unwrap(await client.api.projects({ projectId })['email-alerts'].get())
    },
    async setProjectEmailAlerts(projectId: string, enabled: boolean) {
        return unwrap(await client.api.projects({ projectId })['email-alerts'].patch({ enabled }))
    },
    async listUserNotificationPreferences() {
        return unwrap(await client.api['notification-preferences'].get())
    },

    async updateUserNotificationPreference(
        kind: NotificationPreference['kind'],
        inAppEnabled: boolean
    ) {
        return unwrap(
            await client.api['notification-preferences']({ kind }).patch({ inAppEnabled })
        )
    },

    async getPersonalNotificationSettings() {
        return unwrap(await client.api.user['notification-settings'].get())
    },

    async setAccountLanguage(language: string | null) {
        return unwrap(await client.api.user['notification-settings'].language.patch({ language }))
    },

    async setPersonalNotificationPreference(input: {
        eventKind:
            | 'approval_waiting'
            | 'publication_failed'
            | 'manual_due'
            | 'client_review_decided'
            | 'post_comment_mention'
            | 'connection_needs_attention'
            | 'post_assigned'
            | 'weekly_digest'
        channel: string
        enabled: boolean
    }) {
        return unwrap(await client.api.user['notification-settings'].preferences.patch(input))
    },

    async setPersonalNotificationChannel(
        channel: string,
        configuration: Record<string, string>,
        secret?: string
    ) {
        return unwrap(
            await client.api.user['notification-settings']
                .channels({ channel })
                .put({ configuration, ...(secret === undefined ? {} : { secret }) })
        )
    },

    async setWeeklyDigestSchedule(input: { weekday: number; hour: number; timeZone: string }) {
        return unwrap(
            await client.api.user['notification-settings'].digest.patch({
                weekday: input.weekday,
                hour: input.hour,
                timeZone: input.timeZone,
            })
        )
    },

    async previewWeeklyDigest(channel: string, projectId?: string) {
        return unwrap(
            await client.api.user['notification-settings']
                .channels({ channel })
                ['digest-preview'].post(projectId === undefined ? {} : { projectId })
        )
    },

    async clearPersonalNotificationChannel(channel: string) {
        return unwrap(await client.api.user['notification-settings'].channels({ channel }).delete())
    },

    async testPersonalNotificationChannel(
        channel: string,
        configuration?: Record<string, string>,
        secret?: string
    ) {
        return unwrap(
            await client.api.user['notification-settings'].channels({ channel }).test.post({
                ...(configuration === undefined ? {} : { configuration }),
                ...(secret === undefined ? {} : { secret }),
            })
        )
    },

    async disconnectPublisher(projectId: string, channelId: string) {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId }).publisher.delete()
        )
    },

    async createChannel(
        projectId: string,
        name: string,
        profile: ChannelCreationProfile = 'manual-message',
        executionMode?: 'automatic' | 'manual'
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels.post({ name, profile, ...(executionMode ? { executionMode } : {}) })
        )
    },

    /** Gives a channel published by hand with generic rules a platform's rules (GH #146). */
    async convertChannelProfile(
        projectId: string,
        channelId: string,
        profile: ChannelPlatformProfile
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .profile.upgrade.post({ profile })
        )
    },

    async renameChannel(
        projectId: string,
        channelId: string,
        name: string,
        expectedRevision: number
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .patch({ name, expectedRevision })
        )
    },

    async archiveChannel(projectId: string, channelId: string, expectedRevision: number) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .archive.post({ expectedRevision })
        )
    },

    async restoreChannel(projectId: string, channelId: string, expectedRevision: number) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .restore.post({ expectedRevision })
        )
    },

    async deleteChannel(projectId: string, channelId: string, expectedRevision: number) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .delete({ expectedRevision })
        )
    },

    async listChannelOccupancy(projectId: string, range: { from: number; to: number }) {
        return unwrap(
            await client.api.projects({ projectId })['channel-occupancy'].get({ query: range })
        )
    },

    async listWorkspaceChannels(workspaceId: string, includeArchived = false) {
        return unwrap(
            await client.api
                .workspaces({ workspaceId })
                .channels.get({ query: { includeArchived } })
        )
    },
    /**
     * What Postdot knows about each channel's grant: when it expires, why it last failed, and
     * when a person has to reconnect it. Served from observations, never a live platform call.
     */
    async getConnectionHealth(workspaceId: string) {
        return unwrap(await client.api.workspaces({ workspaceId })['connection-health'].get())
    },
    async attachWorkspaceChannel(
        workspaceId: string,
        channelId: string,
        projectId: string,
        expectedRevision: number
    ) {
        return unwrap(
            await client.api
                .workspaces({ workspaceId })
                .channels({ channelId })
                .attachments.post({ projectId, expectedRevision })
        )
    },
    async withdrawWorkspaceChannel(
        workspaceId: string,
        channelId: string,
        projectId: string,
        expectedRevision: number,
        lastAttachment?: 'archive'
    ) {
        return unwrap(
            await client.api
                .workspaces({ workspaceId })
                .channels({ channelId })
                .withdraw.post({ projectId, expectedRevision, lastAttachment })
        )
    },
    async transferWorkspaceChannelManagement(
        workspaceId: string,
        channelId: string,
        projectId: string,
        expectedRevision: number
    ) {
        return unwrap(
            await client.api
                .workspaces({ workspaceId })
                .channels({ channelId })
                .management.post({ projectId, expectedRevision })
        )
    },
    async transferChannelManagement(
        projectId: string,
        channelId: string,
        targetProjectId: string,
        expectedRevision: number
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .management.post({ projectId: targetProjectId, expectedRevision })
        )
    },
    async getWorkspaceChannelCadence(workspaceId: string, channelId: string) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).channels({ channelId }).cadence.get()
        )
    },
    async configureWorkspaceChannelCadence(
        workspaceId: string,
        channelId: string,
        input: {
            expectedRevision: number
            timeZone: string
            dailyMax: number | null
            weeklyMax: number | null
            minimumIntervalMs: number | null
            slots?: { weekday: number; minuteOfDay: number }[]
        }
    ) {
        return unwrap(
            await client.api.workspaces({ workspaceId }).channels({ channelId }).cadence.put(input)
        )
    },
    async getChannelSharing(projectId: string, channelId: string) {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId }).sharing.get()
        )
    },

    async attachChannel(
        projectId: string,
        channelId: string,
        targetProjectId: string,
        expectedRevision: number
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .attachments.post({ projectId: targetProjectId, expectedRevision })
        )
    },

    async withdrawChannel(
        projectId: string,
        channelId: string,
        attachedProjectId: string,
        input: { readonly expectedRevision: number; readonly lastAttachment?: 'archive' }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .attachments({ attachedProjectId })
                .withdraw.post(input)
        )
    },

    async connectCustomHttpPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectCustomHttpPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher['custom-http'].connect.post(input)
        )
    },

    async getPost(projectId: string, postId: string) {
        return unwrap(await client.api.projects({ projectId }).posts({ postId }).get())
    },

    async listPostPendingQuotes(projectId: string, postId: string) {
        return unwrap(
            await client.api.projects({ projectId }).posts({ postId })['pending-quotes'].get()
        )
    },

    async addPostPendingQuote(
        projectId: string,
        postId: string,
        input: WebApiRequests['addPostPendingQuote']
    ) {
        return unwrap(
            await client.api.projects({ projectId }).posts({ postId })['pending-quotes'].post(input)
        )
    },

    async removePostPendingQuote(projectId: string, postId: string, quoteId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                ['pending-quotes']({ quoteId })
                .delete()
        )
    },

    async savePostComposition(
        projectId: string,
        postId: string,
        input: WebApiRequests['savePostComposition']
    ) {
        return unwrap(
            await client.api.projects({ projectId }).posts({ postId }).composition.put(input)
        )
    },

    async savePostSource(
        projectId: string,
        postId: string,
        input: WebApiRequests['savePostSource']
    ) {
        return unwrap(await client.api.projects({ projectId }).posts({ postId }).patch(input))
    },

    async addPostDestinations(
        projectId: string,
        postId: string,
        input: WebApiRequests['addPostDestinations']
    ) {
        return unwrap(
            await client.api.projects({ projectId }).posts({ postId }).destinations.post(input)
        )
    },

    async importPostsCsv(
        projectId: string,
        input: {
            csv: string
            dryRun: boolean
            defaultChannelIds?: readonly string[]
            preset?: string
            mapping?: {
                text: string | null
                scheduledAt: string | null
                title: string | null
                channels: string | null
                mediaUrl: string | null
                link: string | null
                tags: string | null
            }
            dateFormat?: 'iso' | 'us' | 'eu'
            timeColumn?: string | null
            channelNameToId?: Record<string, string>
            timeZone?: string
            importId?: string
        }
    ) {
        const requestBody = {
            csv: input.csv,
            dryRun: input.dryRun,
            defaultChannelIds:
                input.defaultChannelIds === undefined ? undefined : [...input.defaultChannelIds],
            preset: input.preset,
            mapping: input.mapping,
            dateFormat: input.dateFormat,
            timeColumn: input.timeColumn,
            channelNameToId: input.channelNameToId,
            ...(input.timeZone === undefined ? {} : { timeZone: input.timeZone }),
            ...(input.importId === undefined ? {} : { importId: input.importId }),
        }
        return unwrap(
            await client.api.projects({ projectId }).posts['import-csv'].post(requestBody)
        )
    },

    async detectCsvMapping(projectId: string, csv: string) {
        return unwrap(
            await client.api.projects({ projectId }).posts['import-csv'].detect.post({ csv })
        )
    },

    async listProjectExports(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).exports.get())
    },

    async createProjectExport(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).exports.post())
    },

    async importProjectArchive(input: { readonly archive: string; readonly workspaceId?: string }) {
        return unwrap(
            await client.api.exports.import.post({
                archive: input.archive,
                ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
            })
        )
    },

    /**
     * Reads a ready archive through its expiring link so a refusal (an expired
     * link, lost editor access) arrives as an error to show, not as a downloaded
     * error document. The caller saves the blob under the returned file name.
     */
    async fetchProjectArchiveDownload(downloadUrl: string, fallbackFileName: string) {
        const response = await fetch(downloadUrl, { credentials: 'same-origin' })
        if (!response.ok) throw errorFrom(response.status, await response.json().catch(() => null))
        const disposition = response.headers.get('content-disposition') ?? ''
        const named = /filename="([^"]+)"/.exec(disposition)
        return {
            blob: await response.blob(),
            filename: named?.[1] ?? fallbackFileName,
        }
    },

    async createPost(projectId: string, input: WebApiRequests['createPost']) {
        return withCadenceConfirmation(async cadenceConfirmation =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .posts.post({ ...input, cadenceConfirmation })
            )
        )
    },

    async getPublicationComposerDraft(projectId: string, expectedUserId: string) {
        const { draft } = unwrap(
            await client.api
                .projects({ projectId })
                ['publication-composer-draft'].get({ query: { expectedUserId } })
        )
        return { draft: draft === null ? null : parsePublicationComposerDraft(draft) }
    },

    async savePublicationComposerDraft(
        projectId: string,
        expectedRevision: number,
        content: PublicationComposerDraftContent,
        expectedDraftId: string | undefined,
        expectedUserId: string
    ) {
        const { draft } = unwrap(
            await client.api.projects({ projectId })['publication-composer-draft'].put({
                expectedRevision,
                content,
                expectedDraftId,
                expectedUserId,
            })
        )
        return { draft: parsePublicationComposerDraft(draft) }
    },

    async deletePublicationComposerDraft(
        projectId: string,
        expectedRevision: number | undefined,
        expectedDraftId: string | undefined,
        expectedUserId: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                ['publication-composer-draft'].delete(undefined, {
                    query: { expectedRevision, expectedDraftId, expectedUserId },
                })
        )
    },

    async listDuePublications(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).publications.due.get())
    },

    async listPublications(projectId: string, options: WebApiRequests['listPublications'] = {}) {
        const query = {
            ...(options.tagIds === undefined || options.tagIds.length === 0
                ? {}
                : { tagIds: [...options.tagIds] }),
            ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
            ...(options.limit === undefined ? {} : { limit: options.limit }),
            ...(options.sort === undefined ? {} : { sort: options.sort }),
            ...(options.channelId === undefined ? {} : { channelId: options.channelId }),
            ...(options.postId === undefined ? {} : { postId: options.postId }),
            ...(options.assignee === undefined ? {} : { assignee: options.assignee }),
            ...(options.campaignId === undefined ? {} : { campaignId: options.campaignId }),
            ...(options.state === undefined ? {} : { state: options.state }),
            ...(options.from === undefined ? {} : { from: options.from }),
            ...(options.to === undefined ? {} : { to: options.to }),
            ...(options.includeSummary === undefined
                ? {}
                : { includeSummary: options.includeSummary }),
        }
        return unwrap(
            await client.api.projects({ projectId }).publications.get({
                query: Object.keys(query).length === 0 ? undefined : query,
            })
        )
    },

    async listPublicationApprovalRequests(projectId: string) {
        return unwrap(
            await client.api.projects({ projectId }).publications['approval-requests'].get()
        )
    },

    async approvePublicationApprovalRequest(
        projectId: string,
        publicationId: string,
        options: WebApiRequests['approvePublicationApprovalRequest'] = {}
    ) {
        const body = {
            ...(options.scheduledAt === undefined ? {} : { scheduledAt: options.scheduledAt }),
            ...(options.publishNow === undefined ? {} : { publishNow: options.publishNow }),
        }
        return withCadenceConfirmation(async cadenceConfirmation =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .publications({ publicationId })
                    ['approval-request'].approve.post({ ...body, cadenceConfirmation })
            )
        )
    },

    async listPublicationReviewLinks(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['review-links'].get()
        )
    },

    async createPublicationReviewLink(
        projectId: string,
        publicationId: string,
        body: WebApiRequests['createPublicationReviewLink']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['review-links'].post(body)
        )
    },

    async revokePublicationReviewLink(
        projectId: string,
        publicationId: string,
        reviewLinkId: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['review-links']({ reviewLinkId })
                .delete()
        )
    },

    async rejectPublicationApprovalRequest(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['approval-request'].reject.post({})
        )
    },

    async getPublicationDestination(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .destination.get()
        )
    },
    async confirmPublicationDestination(
        projectId: string,
        publicationId: string,
        input: WebApiRequests['confirmPublicationDestination']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['confirm-destination'].post(input)
        )
    },

    async getPublicationEditor(projectId: string, publicationId: string, expectedUserId?: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .editor.get({ query: { expectedUserId } })
        )
    },

    async savePublicationDraft(
        projectId: string,
        publicationId: string,
        input: WebApiRequests['savePublicationDraft']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .draft.patch(input)
        )
    },

    async assessPublicationDraftAdoption(
        projectId: string,
        publicationId: string,
        input: DraftProfileAdoptionInput
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .draft['assess-adoption'].post(input)
        )
    },
    async adoptPublicationDraftProfile(
        projectId: string,
        publicationId: string,
        input: DraftProfileAdoptionInput
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .draft['adopt-profile'].post(input)
        )
    },
    async listPublicationDraftAdoptions(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .draft.adoptions.get()
        )
    },

    async movePublication(
        projectId: string,
        publicationId: string,
        input: WebApiRequests['movePublication']
    ) {
        return withCadenceConfirmation(async cadenceConfirmation =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .publications({ publicationId })
                    .move.post({ ...input, cadenceConfirmation })
            )
        )
    },
    async promotePublicationDraft(
        projectId: string,
        publicationId: string,
        expectedRevision: number,
        scheduledAt?: number | null,
        expectedUserId?: string,
        settings?: {
            readonly expectedPublicationUpdatedAt?: number
            readonly deliveryMode?: 'manual' | 'automatic'
            readonly planned?: boolean
        }
    ) {
        return withCadenceConfirmation(async cadenceConfirmation =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .publications({ publicationId })
                    .draft.promote.post({
                        expectedRevision,
                        scheduledAt,
                        cadenceConfirmation,
                        expectedUserId,
                        ...settings,
                    })
            )
        )
    },
    async reschedulePublications(
        projectId: string,
        publicationIds: readonly string[],
        scheduledAt: number,
        scheduledTimes?: Record<string, number>,
        expectedUserId?: string,
        expectedPublicationUpdatedAt?: number,
        recurrenceScope?: 'occurrence' | 'following'
    ) {
        return withCadenceConfirmation(async cadenceConfirmation =>
            unwrap(
                await client.api.projects({ projectId }).publications.schedule.patch({
                    publicationIds: [...publicationIds],
                    scheduledAt,
                    scheduledTimes,
                    expectedUserId,
                    expectedPublicationUpdatedAt,
                    cadenceConfirmation,
                    recurrenceScope,
                })
            )
        )
    },
    async bulkEditPublications(
        projectId: string,
        input: {
            readonly postIds: readonly string[]
            readonly addTagIds?: readonly string[]
            readonly removeTagIds?: readonly string[]
            readonly addChannelIds?: readonly string[]
            readonly removeChannelIds?: readonly string[]
            readonly shift?: { readonly amount: number; readonly unit: 'hours' | 'days' }
        }
    ) {
        return unwrap(
            await client.api.projects({ projectId }).publications['bulk-edit'].patch({
                postIds: [...input.postIds],
                addTagIds: input.addTagIds === undefined ? undefined : [...input.addTagIds],
                removeTagIds:
                    input.removeTagIds === undefined ? undefined : [...input.removeTagIds],
                addChannelIds:
                    input.addChannelIds === undefined ? undefined : [...input.addChannelIds],
                removeChannelIds:
                    input.removeChannelIds === undefined ? undefined : [...input.removeChannelIds],
                shift: input.shift,
            })
        )
    },
    async getChannelAssistantInstruction(projectId: string, channelId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                ['assistant-instruction'].get()
        )
    },
    async setChannelAssistantInstruction(
        projectId: string,
        channelId: string,
        settings: {
            instruction: string
            browserProfile: string
            autonomyMode?: 'confirm' | 'autonomous'
            allowedDomains?: string[]
        } | null
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                ['assistant-instruction'].put({ settings })
        )
    },
    async getChannelGif(projectId: string, channelId: string) {
        return unwrap(await client.api.projects({ projectId }).channels({ channelId }).gif.get())
    },
    async configureChannelGif(projectId: string, channelId: string, reupload: boolean) {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId }).gif.put({ reupload })
        )
    },
    async getChannelCadence(projectId: string, channelId: string) {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId }).cadence.get()
        )
    },
    async findFreeChannelSlots(projectId: string, channelIds: readonly string[]) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels['find-slots'].post({ channelIds: [...channelIds], count: 1 })
        )
    },
    async getChannelBestTime(projectId: string, channelId: string) {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId })['best-time'].get()
        )
    },
    async configureChannelCadence(
        projectId: string,
        channelId: string,
        input: {
            expectedRevision: number
            timeZone: string
            dailyMax: number | null
            weeklyMax: number | null
            minimumIntervalMs: number | null
            slots?: { weekday: number; minuteOfDay: number }[]
        }
    ) {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId }).cadence.put(input)
        )
    },
    async getPublicationCadence(projectId: string, publicationId: string) {
        return unwrap(
            await client.api.projects({ projectId }).publications({ publicationId }).cadence.get()
        )
    },
    async overridePublicationCadence(
        projectId: string,
        publicationId: string,
        confirmation: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['cadence-override'].post({ confirmation })
        )
    },
    async cancelPublications(projectId: string, publicationIds: readonly string[]) {
        return unwrap(
            await client.api.projects({ projectId }).publications.cancel.patch({
                publicationIds: [...publicationIds],
            })
        )
    },

    /** Cancels every scheduled channel of a post; the confirmed set guards against changes. */
    async cancelPost(projectId: string, postId: string, expectedPublicationIds: readonly string[]) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .cancel.post({
                    expectedPublicationIds: [...expectedPublicationIds],
                })
        )
    },

    async duplicatePost(projectId: string, postId: string) {
        // The copy marker is written in the requester's locale at creation (PUB-19).
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .duplicate.post({ locale: getLocale() })
        )
    },

    async getPublicationPlatformEdit(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['edit-remote'].get()
        )
    },

    async editPublicationOnPlatform(
        projectId: string,
        publicationId: string,
        input: {
            requestId: string
            expectedExternalId: string
            expectedRevision: string | null
            content: RemoteEditContent
        }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['edit-remote'].post({
                    ...input,
                    content: {
                        ...input.content,
                        tags: input.content.tags ? [...input.content.tags] : undefined,
                    },
                })
        )
    },

    async listPlatformActions(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['platform-review'].get()
        )
    },

    async resolvePlatformAction(
        projectId: string,
        publicationId: string,
        input: WebApiRequests['resolvePlatformAction']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['platform-review'].post(input)
        )
    },

    async getPublicationPlatformEngagement(
        projectId: string,
        publicationId: string,
        action: 'like' | 'repost',
        refresh = false
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['engagement-remote'].get({
                    query: { action, refresh: refresh ? 'true' : undefined },
                })
        )
    },

    async setPublicationPlatformEngagement(
        projectId: string,
        publicationId: string,
        input: {
            action: 'like' | 'repost'
            active: boolean
            requestId: string
            expectedExternalId: string
            expectedRevision: string | null
        }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['engagement-remote'].post(input)
        )
    },

    async getPublicationPlatformPin(projectId: string, publicationId: string, refresh = false) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['pin-remote'].get({ query: refresh ? { refresh: 'true' } : {} })
        )
    },

    async setPublicationPlatformPin(
        projectId: string,
        publicationId: string,
        input: {
            requestId: string
            expectedExternalId: string
            expectedRevision: string | null
            pinned: boolean
        }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['pin-remote'].post(input)
        )
    },

    async removePublicationFromPlatform(
        projectId: string,
        publicationId: string,
        input?: { readonly expectedExternalId?: string }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                ['remove-remote'].post(input ?? {})
        )
    },

    /**
     * Moves a post to the trash (ADR-107). The published channels the person confirmed guard
     * against one being published meanwhile.
     */
    async deletePost(
        projectId: string,
        postId: string,
        expectedPublishedPublicationIds: readonly string[]
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .delete({ expectedPublishedPublicationIds: [...expectedPublishedPublicationIds] })
        )
    },

    async restorePost(projectId: string, postId: string) {
        return unwrap(await client.api.projects({ projectId }).posts({ postId }).restore.post())
    },

    async purgePost(projectId: string, postId: string) {
        return unwrap(await client.api.projects({ projectId }).posts({ postId }).purge.post())
    },

    async listTrashedPosts(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).trash.posts.get())
    },

    async getProjectPolicy(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).policy.get())
    },

    async updateProjectPolicy(projectId: string, editorsCanRemovePublishedPosts: boolean) {
        return unwrap(
            await client.api.projects({ projectId }).policy.put({ editorsCanRemovePublishedPosts })
        )
    },

    async getTrashSettings() {
        return unwrap(await client.api.settings.trash.get())
    },

    async saveTrashSettings(postRetentionDays: number) {
        return unwrap(await client.api.settings.trash.put({ postRetentionDays }))
    },

    async getMediaSettings() {
        return unwrap(await client.api.settings.media.get())
    },

    async saveMediaSettings(input: {
        maxSourceBytes: number | null
        temporaryVideoRetentionDays: number
    }) {
        return unwrap(await client.api.settings.media.put(input))
    },

    async getErrorReportingSettings() {
        return unwrap(await client.api.settings['error-reporting'].get())
    },

    async saveErrorReportingSettings(input: { enabled: boolean; dsn: string | null }) {
        return unwrap(await client.api.settings['error-reporting'].put(input))
    },

    async getLabsSettings() {
        return unwrap(await client.api.settings.labs.get())
    },

    async saveLabsSettings(
        features: readonly { readonly id: string; readonly enabled: boolean }[],
        browserAccess?: 'editors' | 'owners'
    ) {
        return unwrap(
            await client.api.settings.labs.put({
                features: features.map(feature => ({ id: feature.id, enabled: feature.enabled })),
                ...(browserAccess === undefined ? {} : { browserAccess }),
            })
        )
    },

    async getFeedSettings() {
        return unwrap(await client.api.settings.feeds.get())
    },

    async saveFeedSettings(enabled: boolean) {
        return unwrap(await client.api.settings.feeds.put({ enabled }))
    },

    async getGifSettings() {
        return unwrap(await client.api.settings.gif.get())
    },

    async saveGifSettings(input: { enabled: boolean; apiKey?: string | null }) {
        return unwrap(await client.api.settings.gif.put(input))
    },

    async getGifAvailability() {
        return unwrap(await client.api.gif.availability.get())
    },

    async searchGifs(input: { query?: string; page?: number }, signal?: AbortSignal) {
        return unwrap(
            await client.api.gif.search.get({
                query: input.query === undefined ? {} : { query: input.query },
                fetch: { signal },
            })
        )
    },

    async listTrendingGifs(input: { page?: number }, signal?: AbortSignal) {
        return unwrap(
            await client.api.gif.trending.get({
                query: input.page === undefined ? {} : { page: input.page },
                fetch: { signal },
            })
        )
    },

    async deleteDraftPublication(projectId: string, publicationId: string) {
        return unwrap(
            await client.api.projects({ projectId }).publications({ publicationId }).delete()
        )
    },

    async duplicateDraftPublication(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .duplicate.post({ locale: getLocale() })
        )
    },

    async rebasePublicationDraft(
        projectId: string,
        publicationId: string,
        expectedRevision: number,
        sourceUpdate?: { expectedSourceRevision: number; replaceContent: boolean }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .draft.rebase.post({ expectedRevision, ...sourceUpdate })
        )
    },

    async publishManualPublication(projectId: string, publicationId: string, externalUrl?: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .publish.post(externalUrl === undefined ? {} : { externalUrl })
        )
    },

    async undoManualPublication(projectId: string, publicationId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .publish.undo.post()
        )
    },

    async retryFailedPublication(projectId: string, publicationId: string) {
        return withCadenceConfirmation(async cadenceConfirmation =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .publications({ publicationId })
                    .retry.post({ cadenceConfirmation })
            )
        )
    },

    async reconcileAmbiguousPublication(
        projectId: string,
        publicationId: string,
        input: WebApiRequests['reconcileAmbiguousPublication']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .reconcile.post(input)
        )
    },

    async setPublicationRecurrence(
        projectId: string,
        publicationId: string,
        input: WebApiRequests['setPublicationRecurrence']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .publications({ publicationId })
                .recurrence.put(input)
        )
    },

    async listAuditEvents(projectId: string) {
        return unwrap(await client.api.projects({ projectId })['audit-events'].get())
    },

    async listPostComments(projectId: string, postId: string, publicationId?: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .comments.get({
                    query: publicationId === undefined ? {} : { publicationId },
                })
        )
    },

    async createPostComment(
        projectId: string,
        postId: string,
        input: { body: string; publicationId?: string | null; mentionUserIds?: string[] }
    ) {
        return unwrap(
            await client.api.projects({ projectId }).posts({ postId }).comments.post(input)
        )
    },

    async updatePostComment(
        projectId: string,
        postId: string,
        commentId: string,
        input: { body: string; mentionUserIds?: string[] }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .comments({ commentId })
                .patch(input)
        )
    },

    async deletePostComment(projectId: string, postId: string, commentId: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .comments({ commentId })
                .delete()
        )
    },

    async setPostCommentResolved(
        projectId: string,
        postId: string,
        commentId: string,
        resolved: boolean
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .comments({ commentId })
                .resolution.post({ resolved })
        )
    },

    async setPostAssignee(projectId: string, postId: string, assigneeUserId: string | null) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .assignee.put({ assigneeUserId })
        )
    },

    async createIdea(projectId: string, input: WebApiRequests['createIdea']) {
        return unwrap(await client.api.projects({ projectId }).ideas.post(input))
    },

    async listIdeas(projectId: string) {
        return unwrap(await client.api.projects({ projectId }).ideas.get())
    },

    async listProjectActivity(
        projectId: string,
        options: {
            personUserId?: string
            kind?: 'post' | 'publication' | 'comment' | 'approval' | 'channel'
            limit?: number
        } = {}
    ) {
        return unwrap(
            await client.api.projects({ projectId }).activity.get({
                query: {
                    personUserId: options.personUserId,
                    kind: options.kind,
                    limit: options.limit,
                },
            })
        )
    },
}

export type {
    WebApiRequests,
    MediaListOptions,
    MediaListSort,
    MediaListFamilyFilter,
    MediaListDateFilter,
    MediaListPage,
    PublicationListSort,
    RuntimeChannelProfile,
    CustomChannelProfileInput,
    ChannelCreationProfile,
    ChannelPlatformProfile,
    CustomHttpAuthentication,
    RecoveryState,
    DraftProfileAdoptionInput,
    ProviderApplication,
    ProviderApplicationProvider,
    ProviderApplicationState,
    ProviderApplicationOAuthMode,
    ProviderApplicationInput,
    ProviderApplicationUpdateInput,
    ProviderApplicationUsage,
    ProviderSetupChecklist,
    ProviderSetupProvider,
    ProviderSetupRow,
    ProviderSetupState,
    ProviderSetupTest,
    ProviderSetupTestCheck,
    ProviderSetupTestStep,
    UserApiKey,
    UserApiKeyCapability,
    InstanceSetupStatus,
    AccessSummary,
    AccessInstanceStateRecord,
    AccessInstanceState,
    AccessInstanceMembership,
    AccessInstanceRole,
    AccessInstanceMembershipState,
    AccessInstanceMembershipUpdate,
    CreatedAccessInvitation,
    AccessInvitation,
    AccessInvitationState,
    AccessInvitationPreview,
    AuditEvent,
    PostComment,
    ProjectActivityEntry,
    Channel,
    ChannelListItem,
    ChannelProfileActivation,
    ChannelProfileAssessment,
    ChannelProfileState,
    ChannelProfileVersion,
    DuePublication,
    MediaDeletion,
    MediaAssetUsage,
    MediaFinalize,
    MediaReference,
    MediaReservation,
    Post,
    PublicationEditorState,
    PublisherConnection,
    Project,
    ProjectListItem,
    ProjectCategory,
    ProjectTag,
    WorkspaceClient,
    Publication,
    PublicationSummaryPage,
    ProviderAnalyticsPage,
    Notification,
    NotificationInbox,
    NotificationPreference,
    WorkspaceListResponse,
    WorkspaceSummary,
    WorkspaceListItem,
    WorkspaceRole,
    ProjectUserGrant,
    ProjectMember,
    ProjectInvitation,
    ProjectMemberRole,
    ProjectInvitationStatus,
    ProjectTeamGrant,
    WorkspaceMember,
    WorkspaceTeam,
    WorkspaceTeamMember,
    WorkspaceInvitation,
    WorkspaceChannelsResponse,
    WorkspaceChannel,
    WorkspaceChannelConnectionState,
    ProjectOverview,
    OnboardingChecklist,
    OnboardingChecklistSteps,
} from '@postdot/client'

/** What a person reads about a failed request, and the server's own words for a disclosure. */
export interface ApiErrorDescription {
    /** The result in the reader's language: no server sentence and no machine code (ADR-103 §1). */
    readonly message: string
    /**
     * The server's own explanation, shown only behind a details disclosure. It is technical
     * text in the server's language, so it never joins the sentence a person reads first.
     */
    readonly detail: string | null
    /** The form input this refusal belongs to, when the server named one. */
    readonly field: string | null
}

/**
 * One mapping for every surface (QA2A-15). A code Studio has a sentence for is read in the
 * catalog; anything else becomes an outcome and a next step in the reader's language, and the
 * raw server text waits behind a disclosure instead of being spliced into the frame.
 */
export function describeApiError(error: unknown): ApiErrorDescription {
    if (!(error instanceof ApiError)) {
        // fetch rejects with a TypeError only when the server could not be reached.
        return {
            message:
                error instanceof TypeError ? m.api_request_failed() : m.api_action_unfinished(),
            detail: null,
            field: null,
        }
    }
    const detail = error.message.trim()
    return {
        message: apiErrorDescription(error),
        detail: detail.length > 0 ? detail : null,
        field: error.field,
    }
}

function apiErrorDescription(error: ApiError): string {
    if (error.code === 'cadence_conflict')
        return error.warnings?.length === 0
            ? m.cadence_timing_changed()
            : m.cadence_conflict_description()
    if (error.code === 'channel_lifecycle_conflict')
        return formatChannelLifecycleConflict(error.blockers)
    const message = apiErrorMessage(error.code) ?? unexpectedApiErrorMessage(error)
    if (error.blockers.length === 0) return message

    const labels = error.blockers.map(channelLifecycleBlockerLabel).join(', ')
    return m.api_blockers({ message, blockers: labels })
}

export function formatApiError(error: unknown): string {
    return describeApiError(error).message
}

function channelLifecycleBlockerLabel(blocker: string): string {
    if (blocker === 'active_work') return m.api_blocker_active_work()
    if (blocker === 'pending_authorization') return m.api_blocker_pending_authorization()
    if (blocker === 'publications') return m.api_blocker_publications()
    if (blocker === 'publisher') return m.api_blocker_publisher()
    if (blocker === 'must_be_archived') return m.api_blocker_must_be_archived()
    if (blocker === 'shared') return m.api_blocker_shared()
    // An unrecognized blocker becomes a neutral phrase that fits the sentence
    // `api_blockers` builds; the slug stays in the API so Diagnostics can report it
    // (ADR-103 §1). A full sentence here would end the line with two periods and blame
    // a channel the error may not be about.
    return m.api_blocker_unknown()
}

function apiErrorMessage(code: string): string | null {
    switch (code) {
        case 'destination_changed':
            return m.publication_remote_removal_destination_changed()
        case 'stale_impact':
            return m.lifecycle_error_stale()
        case 'cancellation_required':
            return m.lifecycle_error_cancel()
        case 'name_required':
            return m.lifecycle_error_name()
        case 'uncertain_outcomes':
            return m.lifecycle_error_uncertain()
        case 'replacement_required':
            return m.lifecycle_error_replacement()
        case 'workspace_archived':
            return m.lifecycle_error_workspace()
        case 'retirement_started':
            return m.lifecycle_error_started()
        case 'resource_read_only':
            return m.lifecycle_error_read_only()
        case 'stale_revision':
            return m.api_write_conflict()
        case 'retirement_required':
            return m.api_retirement_required()

        case 'empty_response':
            return m.api_empty_response()
        case 'unauthorized':
            return m.api_unauthorized()
        case 'authentication_required':
            return m.api_authentication_required()
        case 'forbidden':
            return m.api_forbidden()
        case 'self_approval_forbidden':
            return m.api_self_approval_forbidden()
        case 'approval_not_allowed':
            return m.api_approval_not_allowed()
        case 'approval_required':
            return m.api_approval_required()
        case 'not_found':
            return m.api_not_found()
        case 'validation_error':
            return m.api_validation_error()
        case 'invalid_input':
            return m.api_invalid_input()
        case 'invalid_transition':
            return m.api_invalid_transition()
        case 'write_conflict':
            return m.api_write_conflict()
        case 'post_in_trash':
            return m.post_trash_notice_title()
        case 'post_sending':
            return m.post_delete_refused_sending()
        case 'post_needs_answer':
            return m.post_delete_refused_needs_answer()
        case 'published_post_removal_forbidden':
            return m.post_delete_refused_published()
        case 'account_changed':
            return m.api_account_changed()
        case 'avatar_metadata':
            return m.account_photo_metadata()
        case 'provider_unavailable':
            return m.api_provider_unavailable()
        case 'media_capacity_exhausted':
            return m.media_capacity_exhausted()
        case 'publisher_exists':
            return m.api_publisher_exists()
        case 'credential_exists':
            return m.api_credential_exists()
        case 'invalid_connection':
            return m.api_invalid_connection()
        case 'invalid_provider_application':
            return m.api_invalid_provider_application()
        case 'invalid_destination':
            return m.api_invalid_destination()
        case 'invalid_token':
            return m.api_invalid_token()
        case 'invalid_bootstrap_token':
            return m.auth_setup_invalid_bootstrap_token()
        case 'already_claimed':
            return m.auth_setup_unavailable()
        case 'invalid_api_key':
            return m.api_invalid_api_key()
        case 'invalid_instance':
            return m.api_invalid_instance()
        case 'network_policy_denied':
            return m.api_network_policy_denied()
        case 'network_resolution_failed':
            return m.api_network_resolution_failed()
        case 'invalid_webhook_url':
            return m.api_invalid_webhook_url()
        case 'unknown_channel':
            return m.api_unknown_channel()
        case 'unsupported_channel':
            return m.api_unsupported_channel()
        case 'insufficient_permissions':
            return m.api_insufficient_permissions()
        case 'publisher_has_active_work':
            return m.api_publisher_has_active_work()
        case 'media_unavailable':
            return m.api_media_unavailable()
        case 'media_in_use':
            return m.api_media_in_use()
        case 'media_url_invalid':
            return m.api_media_url_invalid()
        case 'media_url_unavailable':
            return m.api_media_url_unavailable()
        case 'media_url_redirect':
            return m.api_media_url_redirect()
        case 'media_url_http_error':
            return m.api_media_url_http_error()
        case 'media_url_missing_type':
            return m.api_media_url_missing_type()
        case 'media_url_unsupported_type':
            return m.api_media_url_unsupported_type()
        case 'media_url_too_large':
            return m.api_media_url_too_large()
        case 'media_url_empty':
            return m.api_media_url_empty()
        case 'media_url_upload_failed':
            return m.api_media_url_upload_failed()
        case 'media_storage_unavailable':
        case 'media_storage_failure':
            return m.api_media_storage_unavailable()
        case 'upload_expired':
            return m.api_upload_expired()
        case 'size_mismatch':
            return m.api_size_mismatch()
        case 'provider_failure':
            return m.api_provider_failure()
        case 'rate_limited':
            return m.api_rate_limited()
        case 'internal_error':
            return m.api_server_failed({ code: 'internal_error' })
        case 'notification_test_failed':
            return m.personal_notifications_test_failed()
        case 'payload_too_large':
            return m.project_archive_too_large_message()
        case 'not_a_postdot_archive':
            return m.project_archive_not_archive_message()
        case 'unsupported_archive_version':
            return m.project_archive_newer_message()
        case 'invalid_archive':
            return m.project_archive_damaged_message()
        case 'empty_archive':
            return m.project_archive_empty_message()
        case 'no_workspace':
            return m.project_archive_forbidden_message()
        case 'expired':
            return m.project_archive_expired_message()
        case 'not_ready':
            return m.project_archive_preparing_message()
        default:
            return null
    }
}

/**
 * An error code Studio has no sentence for. The person still gets an outcome and a next step
 * in their language; the server's own words are offered separately, behind a disclosure, and
 * never as the sentence itself.
 */
function unexpectedApiErrorMessage(error: ApiError): string {
    // Only a declared outage has its reason in the catalog; an unexpected failure on the
    // server side is recorded for Diagnostics, which the sentence points at.
    return error.status >= 500 ? m.api_error_unavailable() : m.api_error_unexpected_message()
}

export type { EmailSettings, EmailSettingsInput }

/** One connected agent grant from browser sign-in (SPEC-023). */
export type OAuthGrant = Awaited<ReturnType<typeof api.listOAuthGrants>>['grants'][number]

/** Time taken on a shared channel by another project; anonymous unless that project is readable. */
export type ChannelOccupancy = Awaited<
    ReturnType<typeof api.listChannelOccupancy>
>['occupancy'][number]

const EMAIL_TEST_REASONS = [
    'no_recipient',
    'dns',
    'refused',
    'timeout',
    'tls',
    'authentication',
    'sender_rejected',
    'recipient_rejected',
    'unknown',
] as const

export type EmailTestReason = (typeof EMAIL_TEST_REASONS)[number]

export type EmailTestOutcome =
    | { readonly accepted: true }
    | { readonly accepted: false; readonly reason: EmailTestReason; readonly serverReply?: string }

function isEmailTestReason(value: unknown): value is EmailTestReason {
    return EMAIL_TEST_REASONS.includes(value as EmailTestReason)
}
