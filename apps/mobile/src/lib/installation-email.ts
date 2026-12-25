import type { PostdotClient } from '@postdot/client'

import { refusalWord } from './refusals'
import { read, routesOf, type Call } from './routes'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

/** The mail server of the installation. Its password is written, never read back. */
export interface EmailSettings {
    readonly enabled: boolean
    readonly host: string
    readonly port: number
    readonly secure: boolean
    readonly from: string
    readonly username: string
    readonly hasPassword: boolean
    readonly source: string
}

export interface EmailForm {
    readonly enabled: boolean
    readonly host: string
    readonly port: string
    readonly secure: boolean
    readonly from: string
    readonly username: string
    /** Undefined keeps the saved one, null removes it. */
    readonly password: string | null | undefined
}

interface EmailTest {
    readonly accepted: boolean
    readonly reason?: string
    readonly serverReply?: string
}

interface Routes {
    readonly settings: {
        readonly email: {
            readonly get: Call<EmailSettings>
            readonly put: Call<EmailSettings, Omit<EmailForm, 'port'> & { readonly port: number }>
            readonly test: { readonly post: Call<EmailTest> }
        }
    }
}

const emailOf = (client: PostdotClient) => routesOf<Routes>(client).settings.email

export const readEmail = async (client: PostdotClient) => read(await emailOf(client).get())

export const emailForm = (saved: EmailSettings): EmailForm => ({
    enabled: saved.enabled,
    host: saved.host,
    port: String(saved.port),
    secure: saved.secure,
    from: saved.from,
    username: saved.username,
    password: undefined,
})

/** What is typed as a port, or null for what is not one. */
export function typedPort(typed: string): number | null {
    const text = typed.trim()
    const port = Number(text)
    return /^\d{1,5}$/u.test(text) && port >= 1 && port <= 65_535 ? port : null
}

export async function saveEmail(client: PostdotClient, form: EmailForm) {
    const { password, ...fields } = form
    return read(
        await emailOf(client).put({
            ...fields,
            host: form.host.trim(),
            from: form.from.trim(),
            port: typedPort(form.port) ?? 0,
            ...(password === undefined ? {} : { password }),
        } as Parameters<ReturnType<typeof emailOf>['put']>[0])
    )
}

const testWords: Readonly<Record<string, StudioMessageKey>> = {
    no_recipient: studioKey('smtp_test_no_recipient'),
    dns: studioKey('smtp_test_dns'),
    refused: studioKey('smtp_test_refused'),
    timeout: studioKey('smtp_test_timeout'),
    tls: studioKey('smtp_test_tls'),
    authentication: studioKey('smtp_test_authentication'),
    sender_rejected: studioKey('smtp_test_sender_rejected'),
    recipient_rejected: studioKey('smtp_test_recipient_rejected'),
}

/** Null when the mail server took the message, or why it did not. */
export function testFailure({ accepted, reason, serverReply }: EmailTest, say: Say): string | null {
    if (accepted) return null
    const words = say(testWords[reason ?? ''] ?? studioKey('smtp_test_failed'))
    return serverReply === undefined
        ? words
        : say('smtp_test_failed_reply', { reason: words, reply: serverReply })
}

export const testEmail = async (client: PostdotClient) => read(await emailOf(client).test.post())

export const emailRefusal = (error: unknown): StudioMessageKey => {
    const word = refusalWord(error)
    return word === 'api_request_failed' ? word : studioKey('smtp_save_failed')
}
