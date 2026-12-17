import type { ExternalEffectOutcome } from '@postdot/core'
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
} from '@postdot/db'

import type {
    PersonalChannelAdapter,
    PersonalChannelHttp,
    PersonalNotificationMessage,
} from './channels/adapter'
import { personalNotificationTestText, personalNotificationText } from './messages'

export const PERSONAL_NOTIFICATION_TIMEOUT_MS = 10_000
const maximumResponseBytes = 64 * 1024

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

export interface PersonalNotificationSender {
    deliver(delivery: PersonalNotificationDelivery): Promise<ExternalEffectOutcome>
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

    return {
        async deliver(delivery) {
            if (!(await store.userHasEditorAccess(delivery.userId, delivery.projectId))) {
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
            const text = personalNotificationText({
                locale: language,
                kind: delivery.eventKind,
                postTitle: delivery.context.postTitle,
                channelName: delivery.context.channelName,
            })
            const message: PersonalNotificationMessage = {
                title: text.title,
                body: text.body,
                url: new URL(delivery.urlPath, options.webOrigin).toString(),
                severity: delivery.severity,
                kind: delivery.eventKind,
                eventId: delivery.sourceEventId,
            }
            return adapter.send({
                configuration: stringConfiguration(delivery.configuration),
                secret: await store.resolveSecretForClaim(delivery),
                message,
                resolveEmail: () =>
                    store.resolveRecipientEmail(delivery.userId, delivery.projectId),
                http,
                resolvePushDevices: async () =>
                    options.pushDevices === undefined
                        ? []
                        : (await options.pushDevices.listDevices(delivery.userId)).map(device => ({
                              deviceId: device.id,
                              platform: device.platform,
                              deviceToken: device.deviceToken,
                              publicKey: device.publicKey,
                          })),
                invalidatePushDevice: async deviceId => {
                    await options.pushDevices?.deleteDevice(deviceId)
                },
                touchPushDevice: async deviceId => {
                    await options.pushDevices?.touchDevice(deviceId)
                },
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
                resolvePushDevices: async () =>
                    options.pushDevices === undefined
                        ? []
                        : (await options.pushDevices.listDevices(userId)).map(device => ({
                              deviceId: device.id,
                              platform: device.platform,
                              deviceToken: device.deviceToken,
                              publicKey: device.publicKey,
                          })),
                invalidatePushDevice: async deviceId => {
                    await options.pushDevices?.deleteDevice(deviceId)
                },
                touchPushDevice: async deviceId => {
                    await options.pushDevices?.touchDevice(deviceId)
                },
            })
            if (outcome.type !== 'published') {
                const hint = adapter.testHint === undefined ? '' : ` ${adapter.testHint}`
                throw new PersonalNotificationTestError(
                    `Test failed for ${channelId}. ${outcome.errorMessage}${hint}`
                )
            }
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
