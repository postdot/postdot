import {
    renderPostdotPublicationOutcomeEmail,
    renderPostdotWeeklyDigestEmail,
} from '@postdot/email'
import type { SendMailOptions } from 'nodemailer'

import { withWorkSpan } from '../../../telemetry-instrumentation'
import type { PostdotSmtpConfig } from '../../email/delivery'
import { classifySmtpFailure } from '../email-runtime'
import type { PersonalChannelAdapter } from './adapter'

export function createEmailChannelAdapter(input: {
    readonly id: string
    readonly getSmtp: () => PostdotSmtpConfig | undefined
    readonly transport?: { sendMail(message: SendMailOptions): Promise<unknown> }
}): PersonalChannelAdapter {
    return {
        id: input.id,
        secretRequired: false,
        testHint: 'Check the installation e-mail settings.',
        validateConfiguration() {
            return {}
        },
        secretScope() {
            return ''
        },
        async send({ message, resolveEmail }) {
            if (input.getSmtp() === undefined || input.transport === undefined) {
                return {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    errorMessage: 'E-mail delivery is not configured on this installation',
                }
            }
            const email = await resolveEmail()
            if (email === null) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The e-mail recipient is no longer eligible',
                }
            }
            try {
                const rendered =
                    message.digest === undefined
                        ? await renderPostdotPublicationOutcomeEmail({
                              email,
                              title: message.title,
                              body: message.body,
                              bodySegments: message.bodySegments,
                              // Every word of a personal alert, its button included, speaks
                              // the reader's language.
                              actionLabel: message.actionLabel,
                              url: message.url,
                              lang: message.lang ?? 'en',
                              dir: message.dir ?? 'ltr',
                              // A personal alert answers its own switch, not a project
                              // outcome subscription.
                              notice: null,
                          })
                        : await renderPostdotWeeklyDigestEmail({
                              email,
                              ...message.digest,
                              actionURL: message.url,
                              lang: message.lang ?? 'en',
                              dir: message.dir ?? 'ltr',
                          })
                await withWorkSpan('postdot.email.send', {}, () =>
                    input.transport!.sendMail({ ...rendered, from: input.getSmtp()?.from })
                )
                return { type: 'published' }
            } catch (error) {
                return classifySmtpFailure(error)
            }
        },
    }
}
