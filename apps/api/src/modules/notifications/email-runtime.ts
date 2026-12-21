import {
    NextEventScheduler,
    createExponentialRetryPolicy,
    processNextExternalEffect,
    type ExternalEffectOutcome,
} from '@postdot/core'
import type { NotificationEmailStore } from '@postdot/db'
import { renderPostdotPublicationOutcomeEmail } from '@postdot/email'
import { createTransport, type SendMailOptions } from 'nodemailer'

import { withWorkSpan } from '../../telemetry-instrumentation'
import type { PostdotSmtpConfig } from '../email/delivery'
import { createNotificationProjectionRuntime } from './runtime'

export function createNotificationEmailRuntime(options: {
    store: NotificationEmailStore
    smtp?: PostdotSmtpConfig
    getSmtp?: () => PostdotSmtpConfig | undefined
    webOrigin: string
    transport?: { sendMail(message: SendMailOptions): Promise<unknown> }
    onDeliveryError?: (
        error: unknown,
        context: { readonly projectId: string; readonly publicationId: string }
    ) => void
    onError?: (error: unknown) => void
}) {
    const { store } = options
    const getSmtp = options.getSmtp ?? (() => options.smtp)
    const smtp = options.smtp
    const transport =
        options.transport ??
        createTransport({
            host: smtp!.host,
            port: smtp!.port,
            secure: smtp!.secure,
            connectionTimeout: 15_000,
            greetingTimeout: 15_000,
            socketTimeout: 30_000,
            ...(smtp!.username === undefined
                ? {}
                : { auth: { user: smtp!.username, pass: smtp!.password! } }),
        })
    const scheduler = new NextEventScheduler({
        getNextEventAt: async () =>
            (await getSmtp()) === undefined ? null : store.deliveries.getNextAttemptAt(),
        onError: error => {
            console.error('[postdot-notification-email] delivery scheduler failed')
            try {
                options.onError?.(error)
            } catch {
                // Error reporting must not break the scheduler.
            }
        },
        async processDueEvents() {
            for (let count = 0; count < 100; count++) {
                if (getSmtp() === undefined) break
                const result = await processNextExternalEffect({
                    store: store.deliveries,
                    actorId: 'notification-email-worker',
                    leaseDuration: 120_000,
                    createClaimToken: () => crypto.randomUUID(),
                    retryPolicy: createExponentialRetryPolicy({
                        maxAttempts: 3,
                        initialDelay: 60_000,
                        maximumDelay: 300_000,
                    }),
                    async performExternalEffect(delivery): Promise<ExternalEffectOutcome> {
                        const email = await store.resolveRecipient(delivery)
                        if (email === null)
                            return {
                                type: 'permanent_failure',
                                effectOccurred: false,
                                errorMessage: 'The email recipient is no longer eligible',
                            }
                        if (
                            delivery.kind !== 'publication_failed' &&
                            delivery.kind !== 'publication_ambiguous' &&
                            delivery.kind !== 'webhook_paused'
                        )
                            return {
                                type: 'permanent_failure',
                                effectOccurred: false,
                                errorMessage: 'Unsupported email alert kind',
                            }
                        const webhookPaused = delivery.kind === 'webhook_paused'
                        const url = new URL(
                            webhookPaused
                                ? `/dashboard/projects/${encodeURIComponent(delivery.projectId)}/settings#project-webhooks`
                                : `/dashboard/projects/${encodeURIComponent(delivery.projectId)}/publications/${encodeURIComponent(delivery.subject.id)}`,
                            options.webOrigin
                        )
                        try {
                            const message = await renderPostdotPublicationOutcomeEmail({
                                email,
                                title: delivery.title,
                                body: delivery.body,
                                url: url.toString(),
                                actionLabel: webhookPaused ? 'Open webhook settings' : undefined,
                            })
                            if (
                                (await store.resolveRecipient(delivery)) !== email ||
                                getSmtp() === undefined
                            )
                                return {
                                    type: 'permanent_failure',
                                    effectOccurred: false,
                                    errorMessage: 'The email recipient changed before dispatch',
                                }
                            await withWorkSpan('postdot.email.send', {}, () =>
                                transport.sendMail({ ...message, from: getSmtp()?.from })
                            )
                            return { type: 'published' }
                        } catch (error) {
                            try {
                                options.onDeliveryError?.(error, {
                                    projectId: delivery.projectId,
                                    publicationId: delivery.subject.id,
                                })
                            } catch {
                                // Error reporting must not change delivery classification.
                            }
                            // SMTP may have accepted DATA before the connection failed. Never blindly resend.
                            return classifySmtpFailure(error)
                        }
                    },
                })
                if (result.outcome === 'idle') break
            }
        },
    })
    const projection = createNotificationProjectionRuntime(
        {
            listProjectIds: () => store.deliveries.listProjectIds(),
            async project(projectId) {
                const result = await store.deliveries.project(projectId)
                if (scheduler.state === 'started') await scheduler.replan()
                return result
            },
        },
        {
            onError: error => {
                console.error('[postdot-notification-email] projection failed')
                try {
                    options.onError?.(error)
                } catch {
                    // Error reporting must not break projection recovery.
                }
            },
        }
    )
    return {
        async start() {
            await store.deliveries.recoverExpiredClaims(Date.now())
            // A startup retry after a partial failure must not restart the scheduler.
            if (scheduler.state === 'idle') await scheduler.start()
            await projection.start()
        },
        runProjects: projection.runProjects,
        async replan() {
            if (scheduler.state === 'started' || scheduler.state === 'running')
                await scheduler.replan()
        },
        async stop() {
            await projection.stop()
            await scheduler.stop()
        },
    }
}

export function classifySmtpFailure(error: unknown): ExternalEffectOutcome {
    const failure =
        typeof error === 'object' && error !== null ? (error as { responseCode?: unknown }) : {}
    if (
        typeof failure.responseCode === 'number' &&
        failure.responseCode >= 400 &&
        failure.responseCode < 600
    ) {
        return {
            type: failure.responseCode < 500 ? 'retryable_failure' : 'permanent_failure',
            effectOccurred: false,
            errorMessage: 'SMTP rejected the email',
        }
    }
    return { type: 'ambiguous', errorMessage: 'The SMTP delivery outcome could not be confirmed' }
}
