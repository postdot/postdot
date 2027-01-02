import {
    weeklyDigestPayload,
    type ExternalEffectOutcome,
    type WeeklyDigestPayload,
} from '@postdot/core'
import {
    createCustomHttpEndpointAuthorizer,
    createNodeHttpRequester,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    type CustomHttpEgressOptions,
    type CustomHttpRequester,
} from '@postdot/custom-http'
import type {
    PersonalNotificationDelivery,
    PersonalNotificationStore,
    PushDeviceStore,
    WeeklyDigestStore,
} from '@postdot/db'

import { weeklyDigestIntlLocale, weeklyDigestLocale } from './catalogs/digest'
import type {
    PersonalChannelAdapter,
    PersonalChannelHttp,
    PersonalNotificationMessage,
} from './channels/adapter'
import {
    personalNotificationActionLabel,
    personalNotificationTestText,
    personalNotificationText,
} from './messages'
import { weeklyDigestMessage } from './weekly-digest-message'

export const PERSONAL_NOTIFICATION_TIMEOUT_MS = 10_000
const maximumResponseBytes = 64 * 1024

/**
 * A sentence a reader can end: the transport failure and the channel's own hint are
 * two sentences, never one run-on line (QA 0.8.0 P8).
 */
function endSentence(text: string): string {
    const trimmed = text.trim()
    return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

export class PersonalNotificationTestError extends Error {
    readonly code = 'notification_test_failed' as const
    /** The setup field to fix, when the refusal belongs to one. */
    readonly field: string | null

    constructor(message: string, options: { readonly field?: string } = {}) {
        super(message)
        this.name = 'PersonalNotificationTestError'
        this.field = options.field ?? null
    }
}

export type { PersonalNotificationMessage }

export interface WeeklyDigestPreview {
    readonly projectId: string
    readonly projectName: string
}

export interface PersonalNotificationSender {
    deliver(delivery: PersonalNotificationDelivery): Promise<ExternalEffectOutcome>
    /** Sends a digest right now, so a member can see what the weekly one looks like. */
    sendDigestPreview(
        userId: string,
        channel: string,
        input?: { readonly projectId?: string }
    ): Promise<WeeklyDigestPreview>
    /** Sends a message that is no event of a project, such as the one of a dot (ADR-118). */
    sendMessage(
        userId: string,
        channel: string,
        message: {
            readonly title: string
            readonly body: string
            readonly urlPath: string
            readonly kind: string
            readonly eventId: string
            readonly face?: string
        }
    ): Promise<ExternalEffectOutcome>
    /** Rotates the installation push signing key at the relay (ADR-115 L4). */
    rotateMobileInstallationIdentity(): Promise<boolean>
    sendTest(
        userId: string,
        channel: string,
        override?: {
            readonly configuration?: Readonly<Record<string, string>>
            readonly secret?: string | null
        }
    ): Promise<void>
}

export interface CreatePersonalNotificationSenderOptions extends CustomHttpEgressOptions {
    readonly store: PersonalNotificationStore
    /** The digest outbox and reads; absent means no digest preview is offered. */
    readonly digestStore?: WeeklyDigestStore
    readonly adapters: ReadonlyMap<string, PersonalChannelAdapter>
    readonly webOrigin: string
    /** Mobile push devices (ADR-115); absent means the mobile channel has none. */
    readonly pushDevices?: PushDeviceStore
    readonly requester?: CustomHttpRequester
    readonly timeoutMs?: number
}

export function createPersonalNotificationSender(
    options: CreatePersonalNotificationSenderOptions
): PersonalNotificationSender {
    const { store, adapters } = options
    const authorizer = createCustomHttpEndpointAuthorizer({
        privateDestinations: options.privateDestinations,
        resolveHostname: options.resolveHostname,
    })
    const requester = options.requester ?? createNodeHttpRequester()
    const timeoutMs = options.timeoutMs ?? PERSONAL_NOTIFICATION_TIMEOUT_MS

    async function request(input: {
        readonly method: 'POST'
        readonly url: string
        readonly origin: string
        readonly headers: Readonly<Record<string, string>>
        readonly body: string
        readonly contentType: string
        readonly sensitivePath?: boolean
    }): Promise<{ status: number | null; body: string; message: string | null }> {
        let authorized
        try {
            authorized = await authorizer.authorize(input.origin)
        } catch (error) {
            if (error instanceof CustomHttpResolutionError) {
                return {
                    status: null,
                    body: '',
                    message: 'The notification server address could not be resolved',
                }
            }
            if (error instanceof CustomHttpPolicyError) {
                return { status: null, body: '', message: error.message }
            }
            return {
                status: null,
                body: '',
                message: 'The notification server could not be authorized',
            }
        }
        const bodyBytes = Buffer.from(input.body, 'utf8')
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await requester.request(
                {
                    method: input.method,
                    url: new URL(input.url),
                    address: authorized.selectedAddress,
                    addresses: authorized.addresses,
                    ...(input.sensitivePath === true ? { sensitivePath: true as const } : {}),
                    headers: input.headers,
                    body: {
                        contentType: input.contentType,
                        contentLength: bodyBytes.byteLength,
                        async write(writeChunk) {
                            await writeChunk(bodyBytes)
                        },
                    },
                    maxResponseBytes: maximumResponseBytes,
                },
                controller.signal
            )
            return { status: response.status, body: response.body, message: null }
        } catch {
            return {
                status: null,
                body: '',
                message: controller.signal.aborted
                    ? `The notification server did not answer within ${timeoutMs}ms`
                    : 'The notification server could not be reached',
            }
        } finally {
            clearTimeout(timer)
        }
    }

    const http: PersonalChannelHttp = {
        postText: input =>
            request({ ...input, method: 'POST', contentType: 'text/plain; charset=utf-8' }),
        postJson: input =>
            request({
                ...input,
                method: 'POST',
                headers: { 'content-type': 'application/json', ...input.headers },
                contentType: 'application/json',
            }),
    }

    function stringConfiguration(
        configuration: Readonly<Record<string, unknown>>
    ): Record<string, string> {
        const result: Record<string, string> = {}
        for (const [key, value] of Object.entries(configuration)) {
            if (typeof value === 'string') result[key] = value
        }
        return result
    }

    const devicesOf = (userId: string) => ({
        resolvePushDevices: async () =>
            options.pushDevices === undefined
                ? []
                : (await options.pushDevices.listDevices(userId)).map(device => ({
                      deviceId: device.id,
                      platform: device.platform,
                      deviceToken: device.deviceToken,
                      publicKey: device.publicKey,
                  })),
        invalidatePushDevice: async (deviceId: string) => {
            await options.pushDevices?.deleteDevice(deviceId)
        },
        touchPushDevice: async (deviceId: string) => {
            await options.pushDevices?.touchDevice(deviceId)
        },
    })

    return {
        async sendMessage(userId, channelId, { urlPath, ...message }) {
            const adapter = adapters.get(channelId)
            const target = await store.resolveChannelTarget(userId, channelId)
            if (adapter === undefined || target === null)
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: `The channel ${channelId} is not set up`,
                }
            const language = await store.resolveUserLanguage(userId)
            const locale = weeklyDigestLocale(language)
            return adapter.send({
                configuration: target.configuration,
                secret: target.secret,
                message: {
                    ...message,
                    actionLabel: personalNotificationActionLabel(language),
                    url: new URL(urlPath, options.webOrigin).toString(),
                    severity: 'warning',
                    lang: weeklyDigestIntlLocale(locale),
                    dir: rtlLocales.has(locale) ? 'rtl' : 'ltr',
                },
                resolveEmail: () => store.resolveAccountEmail(userId),
                http,
                ...devicesOf(userId),
            })
        },
        async deliver(delivery) {
            const digest = delivery.context.digest ?? null
            const allowed =
                digest === null
                    ? await store.userHasEditorAccess(delivery.userId, delivery.projectId)
                    : await store.userCanReadProject(delivery.userId, delivery.projectId)
            if (!allowed) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The recipient no longer has access to this project',
                }
            }
            const adapter = adapters.get(delivery.channel)
            if (adapter === undefined) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: `Unknown notification channel ${delivery.channel}`,
                }
            }
            const language = await store.resolveUserLanguage(delivery.userId)
            const url = new URL(delivery.urlPath, options.webOrigin).toString()
            let message: PersonalNotificationMessage
            if (digest !== null) {
                message = digestMessage({ payload: digest, locale: language, url })
            } else if (delivery.eventKind === 'weekly_digest') {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The weekly digest delivery carried no digest',
                }
            } else {
                const copy = personalNotificationText({
                    locale: language,
                    kind: delivery.eventKind,
                    postTitle: delivery.context.postTitle,
                    channelName: delivery.context.channelName,
                    reviewer: delivery.context.reviewer ?? null,
                    decision: delivery.context.decision ?? null,
                    attention: delivery.context.attention ?? null,
                    late: delivery.context.late === true,
                })
                message = {
                    title: copy.title,
                    body: copy.body,
                    // The email lays the reader's words out apart from the sentence around them.
                    bodySegments: copy.segments,
                    // The button speaks the reader's language, like the alert around it.
                    actionLabel: personalNotificationActionLabel(language),
                    url,
                    severity: delivery.severity,
                    kind: delivery.eventKind,
                    eventId: delivery.sourceEventId,
                    // The e-mail lays out the reader's language: Arabic and Persian run right to
                    // left in their own faces instead of a Latin fallback.
                    lang: weeklyDigestIntlLocale(weeklyDigestLocale(language)),
                    dir: rtlLocales.has(weeklyDigestLocale(language)) ? 'rtl' : 'ltr',
                }
            }
            return adapter.send({
                configuration: stringConfiguration(delivery.configuration),
                secret: await store.resolveSecretForClaim(delivery),
                message,
                resolveEmail: () =>
                    store.resolveRecipientEmail(delivery.userId, delivery.projectId),
                http,
                ...devicesOf(delivery.userId),
            })
        },
        async sendTest(userId, channelId, override) {
            const adapter = adapters.get(channelId)
            if (adapter === undefined) {
                throw new PersonalNotificationTestError(
                    `Unknown notification channel ${channelId}.`
                )
            }
            const stored = await store.resolveChannelTarget(userId, channelId)
            const configuration =
                override?.configuration !== undefined
                    ? adapter.validateConfiguration(override.configuration)
                    : (stored?.configuration ?? null)
            if (configuration === null) {
                throw new PersonalNotificationTestError(
                    'Set up this channel before sending a test.'
                )
            }
            let secret: string | null = null
            if (override?.secret !== undefined) {
                secret = override.secret
            } else if (
                stored !== null &&
                adapter.secretScope(configuration) === adapter.secretScope(stored.configuration)
            ) {
                secret = stored.secret
            }
            if (adapter.secretRequired && secret === null) {
                throw new PersonalNotificationTestError(
                    'Set up this channel with its secret before sending a test.',
                    { field: 'secret' }
                )
            }
            const language = await store.resolveUserLanguage(userId)
            const testText = personalNotificationTestText(language)
            const outcome = await adapter.send({
                configuration,
                secret,
                message: {
                    title: testText.title,
                    body: testText.body,
                    actionLabel: personalNotificationActionLabel(language),
                    url: new URL(
                        '/dashboard/preferences/notifications',
                        options.webOrigin
                    ).toString(),
                    severity: 'warning',
                    kind: 'test',
                    eventId: 'test',
                },
                resolveEmail: () => store.resolveAccountEmail(userId),
                http,
                ...devicesOf(userId),
            })
            if (outcome.type !== 'published') {
                const hint = adapter.testHint === undefined ? '' : ` ${adapter.testHint}`
                throw new PersonalNotificationTestError(
                    `Test failed for ${channelId}. ${endSentence(outcome.errorMessage)}${hint}`
                )
            }
        },
        async sendDigestPreview(userId, channelId, input) {
            const digestStore = options.digestStore
            if (digestStore === undefined) {
                throw new PersonalNotificationTestError(
                    'The weekly digest is not available on this installation.'
                )
            }
            const adapter = adapters.get(channelId)
            if (adapter === undefined) {
                throw new PersonalNotificationTestError(
                    `Unknown notification channel ${channelId}.`
                )
            }
            const projects = await digestStore.listReadableProjects(userId)
            const project =
                input?.projectId === undefined
                    ? projects[0]
                    : projects.find(candidate => candidate.projectId === input.projectId)
            if (project === undefined) {
                throw new PersonalNotificationTestError(
                    'Join a project before you preview a digest.'
                )
            }
            const stored = await store.resolveChannelTarget(userId, channelId)
            const configuration = stored?.configuration ?? null
            if (configuration === null) {
                throw new PersonalNotificationTestError(
                    'Set up this channel before sending a preview.'
                )
            }
            const secret = stored?.secret ?? null
            if (adapter.secretRequired && secret === null) {
                throw new PersonalNotificationTestError(
                    'Set up this channel with its secret before sending a preview.',
                    { field: 'secret' }
                )
            }
            const language = await store.resolveUserLanguage(userId)
            const settings = await digestStore.getSettings(userId)
            const snapshot = await digestStore.readSnapshot({
                projectId: project.projectId,
                userId,
                at: Date.now(),
                timeZone: settings.schedule.timeZone,
            })
            if (snapshot === null) {
                throw new PersonalNotificationTestError(
                    'That project is no longer available to preview.'
                )
            }
            const payload = weeklyDigestPayload(snapshot, settings.schedule.timeZone)
            const outcome = await adapter.send({
                configuration,
                secret,
                message: digestMessage({
                    payload,
                    locale: language,
                    url: new URL(
                        `/dashboard/projects/${encodeURIComponent(project.projectId)}/performance`,
                        options.webOrigin
                    ).toString(),
                }),
                resolveEmail: () => store.resolveAccountEmail(userId),
                http,
                ...devicesOf(userId),
            })
            if (outcome.type !== 'published') {
                const hint = adapter.testHint === undefined ? '' : ` ${adapter.testHint}`
                throw new PersonalNotificationTestError(
                    `The preview failed for ${channelId}. ${endSentence(outcome.errorMessage)}${hint}`
                )
            }
            return { projectId: project.projectId, projectName: project.projectName }
        },
        async rotateMobileInstallationIdentity(): Promise<boolean> {
            const adapter = adapters.get('mobile') as
                | (PersonalChannelAdapter & {
                      readonly rotateInstallation?: (http: PersonalChannelHttp) => Promise<boolean>
                  })
                | undefined
            if (adapter?.rotateInstallation === undefined) return false
            return adapter.rotateInstallation(http)
        },
    }
}

/** The right-to-left locales the product ships, written right to left in an email client. */
const rtlLocales = new Set(['ar', 'fa', 'ur'])

/** One weekly digest as a channel message: the compact text, plus the email layout when wanted. */
function digestMessage(input: {
    readonly payload: WeeklyDigestPayload
    readonly locale: string | null
    readonly url: string
}): PersonalNotificationMessage {
    const rendered = weeklyDigestMessage({ payload: input.payload, locale: input.locale })
    return {
        title: rendered.title,
        body: rendered.body,
        url: input.url,
        severity: 'success',
        kind: 'weekly_digest',
        eventId: `weekly-digest:${input.payload.projectId}:${input.payload.weekStart}`,
        digest: rendered.email,
        lang: weeklyDigestIntlLocale(weeklyDigestLocale(input.locale)),
        dir: rtlLocales.has(weeklyDigestLocale(input.locale)) ? 'rtl' : 'ltr',
    }
}
