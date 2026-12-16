import type { ExternalEffectOutcome } from '@postdot/core'
import {
    createCustomHttpEndpointAuthorizer,
    createNodeHttpRequester,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    type CustomHttpEgressOptions,
    type CustomHttpRequester,
} from '@postdot/custom-http'
import type { PersonalNotificationDelivery, PersonalNotificationStore } from '@postdot/db'
import { renderPostdotPublicationOutcomeEmail } from '@postdot/email'
import type { SendMailOptions } from 'nodemailer'

import { withWorkSpan } from '../../telemetry-instrumentation'
import type { PostdotSmtpConfig } from '../email/delivery'
import { classifySmtpFailure } from './email-runtime'

export const PERSONAL_NOTIFICATION_TIMEOUT_MS = 10_000
const maximumResponseBytes = 64 * 1024

export class PersonalNotificationTestError extends Error {
    readonly code = 'notification_test_failed' as const
}

export interface PersonalNotificationMessage {
    readonly title: string
    readonly body: string
    readonly url: string
    readonly severity: 'success' | 'warning' | 'error'
}

export interface PersonalNotificationSender {
    deliver(delivery: PersonalNotificationDelivery): Promise<ExternalEffectOutcome>
    sendTest(
        userId: string,
        channel: PersonalNotificationDelivery['channel'],
        override?: {
            readonly configuration?: Readonly<Record<string, string>>
            readonly secret?: string | null
        }
    ): Promise<void>
}

export interface CreatePersonalNotificationSenderOptions extends CustomHttpEgressOptions {
    readonly store: PersonalNotificationStore
    readonly getSmtp?: () => PostdotSmtpConfig | undefined
    readonly transport?: { sendMail(message: SendMailOptions): Promise<unknown> }
    readonly webOrigin: string
    readonly requester?: CustomHttpRequester
    readonly timeoutMs?: number
}

export function createPersonalNotificationSender(
    options: CreatePersonalNotificationSenderOptions
): PersonalNotificationSender {
    const { store } = options
    const getSmtp = options.getSmtp ?? (() => undefined)
    const authorizer = createCustomHttpEndpointAuthorizer({
        privateDestinations: options.privateDestinations,
        resolveHostname: options.resolveHostname,
    })
    const requester = options.requester ?? createNodeHttpRequester()
    const timeoutMs = options.timeoutMs ?? PERSONAL_NOTIFICATION_TIMEOUT_MS

    async function sendEmail(
        userId: string,
        projectId: string | null,
        message: PersonalNotificationMessage
    ): Promise<ExternalEffectOutcome> {
        const smtp = getSmtp()
        if (smtp === undefined) {
            return {
                type: 'retryable_failure',
                effectOccurred: false,
                errorMessage: 'E-mail delivery is not configured on this installation',
            }
        }
        const email =
            projectId === null
                ? await resolveAccountEmailOnly(store, userId)
                : await store.resolveRecipientEmail(userId, projectId)
        if (email === null) {
            return {
                type: 'permanent_failure',
                effectOccurred: false,
                errorMessage: 'The e-mail recipient is no longer eligible',
            }
        }
        try {
            const rendered = await renderPostdotPublicationOutcomeEmail({
                email,
                title: message.title,
                body: message.body,
                url: message.url,
            })
            if (options.transport === undefined) {
                return {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    errorMessage: 'E-mail delivery is not configured on this installation',
                }
            }
            await withWorkSpan('postdot.email.send', {}, () =>
                options.transport!.sendMail({ ...rendered, from: getSmtp()?.from })
            )
            return { type: 'published' }
        } catch (error) {
            return classifySmtpFailure(error)
        }
    }

    async function sendHttp(input: {
        readonly url: string
        readonly origin: string
        readonly headers: Readonly<Record<string, string>>
        readonly body: string
        readonly contentType: string
        readonly sensitivePath?: boolean
    }): Promise<
        | { readonly ok: true; readonly status: number; readonly body: string }
        | { readonly ok: false; readonly status: number | null; readonly message: string }
    > {
        let authorized
        try {
            authorized = await authorizer.authorize(input.origin)
        } catch (error) {
            if (error instanceof CustomHttpResolutionError) {
                return {
                    ok: false,
                    status: null,
                    message: 'The notification server address could not be resolved',
                }
            }
            if (error instanceof CustomHttpPolicyError) {
                return { ok: false, status: null, message: error.message }
            }
            return {
                ok: false,
                status: null,
                message: 'The notification server could not be authorized',
            }
        }
        const bodyBytes = Buffer.from(input.body, 'utf8')
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await requester.request(
                {
                    method: 'POST',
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
            if (response.status >= 200 && response.status <= 299) {
                return { ok: true, status: response.status, body: response.body }
            }
            return {
                ok: false,
                status: response.status,
                message: `The notification server answered with status ${response.status}`,
            }
        } catch {
            return {
                ok: false,
                status: null,
                message: controller.signal.aborted
                    ? `The notification server did not answer within ${timeoutMs}ms`
                    : 'The notification server could not be reached',
            }
        } finally {
            clearTimeout(timer)
        }
    }

    async function sendNtfy(input: {
        readonly serverUrl: string
        readonly topic: string
        readonly token: string | null
        readonly message: PersonalNotificationMessage
    }): Promise<ExternalEffectOutcome> {
        const priority =
            input.message.severity === 'error'
                ? '4'
                : input.message.severity === 'warning'
                  ? '3'
                  : '2'
        const result = await sendHttp({
            url: `${input.serverUrl}/${encodeURIComponent(input.topic)}`,
            origin: input.serverUrl,
            headers: {
                Title: input.message.title,
                Priority: priority,
                Click: input.message.url,
                ...(input.token === null ? {} : { Authorization: `Bearer ${input.token}` }),
            },
            body: `${input.message.body}\n${input.message.url}`,
            contentType: 'text/plain; charset=utf-8',
        })
        if (result.ok) {
            let externalId: string | undefined
            try {
                const parsed = JSON.parse(result.body) as { readonly id?: unknown }
                if (typeof parsed.id === 'string') externalId = parsed.id
            } catch {
                // ntfy answers plain text when caching is on; the status is the receipt.
            }
            return externalId === undefined
                ? { type: 'published' }
                : { type: 'published', externalId }
        }
        return classifyHttpFailure(result.status, result.message)
    }

    async function sendTelegram(input: {
        readonly token: string
        readonly chatId: string
        readonly message: PersonalNotificationMessage
    }): Promise<ExternalEffectOutcome> {
        const result = await sendHttp({
            url: `https://api.telegram.org/bot${input.token}/sendMessage`,
            origin: 'https://api.telegram.org',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                chat_id: input.chatId,
                text: `${input.message.title}\n${input.message.body}\n${input.message.url}`,
            }),
            contentType: 'application/json',
            sensitivePath: true,
        })
        if (result.ok) {
            let externalId: string | undefined
            try {
                const parsed = JSON.parse(result.body) as {
                    readonly ok?: unknown
                    readonly result?: { readonly message_id?: unknown }
                }
                if (parsed.ok !== true) {
                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        errorMessage:
                            'Telegram refused the message. Check the bot token and chat id.',
                    }
                }
                if (typeof parsed.result?.message_id === 'number')
                    externalId = String(parsed.result.message_id)
            } catch {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'Telegram refused the message. Check the bot token and chat id.',
                }
            }
            return externalId === undefined
                ? { type: 'published' }
                : { type: 'published', externalId }
        }
        return classifyHttpFailure(result.status, result.message)
    }

    function classifyHttpFailure(status: number | null, message: string): ExternalEffectOutcome {
        if (status === 429 || (status !== null && status >= 500)) {
            return { type: 'retryable_failure', effectOccurred: false, errorMessage: message }
        }
        if (status === null) {
            return { type: 'retryable_failure', effectOccurred: false, errorMessage: message }
        }
        return { type: 'permanent_failure', effectOccurred: false, errorMessage: message }
    }

    const sender: PersonalNotificationSender = {
        async deliver(delivery) {
            const url = new URL(delivery.urlPath, options.webOrigin).toString()
            const message: PersonalNotificationMessage = {
                title: delivery.title,
                body: delivery.body,
                url,
                severity: delivery.severity,
            }
            if (delivery.channel === 'email') {
                if (!(await store.userCanAccessProject(delivery.userId, delivery.projectId))) {
                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        errorMessage: 'The e-mail recipient is no longer eligible',
                    }
                }
                return sendEmail(delivery.userId, delivery.projectId, message)
            }
            const secret = await store.resolveSecretForClaim(delivery)
            if (delivery.channel === 'ntfy') {
                const serverUrl = asString(delivery.configuration.serverUrl) ?? 'https://ntfy.sh'
                const topic = asString(delivery.configuration.topic)
                if (topic === null) {
                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        errorMessage: 'The ntfy topic is missing',
                    }
                }
                return sendNtfy({ serverUrl, topic, token: secret, message })
            }
            const chatId = asString(delivery.configuration.chatId)
            if (secret === null || chatId === null) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The Telegram setup is incomplete',
                }
            }
            return sendTelegram({ token: secret, chatId, message })
        },
        async sendTest(userId, channel, override) {
            const target = await store.resolveChannelTarget(userId, channel, override)
            if (target === null) {
                throw new PersonalNotificationTestError(
                    channel === 'email'
                        ? 'Verify your account e-mail address before sending a test.'
                        : channel === 'ntfy'
                          ? 'Set up the ntfy topic before sending a test.'
                          : 'Set up Telegram with a bot token and chat id before sending a test.'
                )
            }
            const message: PersonalNotificationMessage = {
                title: 'Postdot test alert',
                body: 'This is a test alert from Postdot.',
                url: new URL('/dashboard/preferences/notifications', options.webOrigin).toString(),
                severity: 'warning',
            }
            let outcome: ExternalEffectOutcome
            if (channel === 'email') {
                outcome = await sendEmail(userId, null, message)
            } else if (channel === 'ntfy') {
                outcome = await sendNtfy({
                    serverUrl: target.configuration.serverUrl ?? 'https://ntfy.sh',
                    topic: target.configuration.topic ?? '',
                    token: target.secret,
                    message,
                })
            } else {
                outcome = await sendTelegram({
                    token: target.secret ?? '',
                    chatId: target.configuration.chatId ?? '',
                    message,
                })
            }
            if (outcome.type !== 'published') {
                throw new PersonalNotificationTestError(
                    testFailureMessage(channel, outcome.errorMessage)
                )
            }
        },
    }
    return sender
}

function asString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

async function resolveAccountEmailOnly(
    store: PersonalNotificationStore,
    userId: string
): Promise<string | null> {
    const settings = await store.getSettings(userId)
    return settings.email.verified ? settings.email.address : null
}

function testFailureMessage(channel: string, detail: string): string {
    if (channel === 'ntfy')
        return `ntfy test failed. ${detail} Check the server URL, topic and access token.`
    if (channel === 'telegram')
        return `Telegram test failed. ${detail} Check the bot token and chat id.`
    return `E-mail test failed. ${detail} Check the installation e-mail settings.`
}
