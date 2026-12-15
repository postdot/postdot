import { expect, test } from 'bun:test'

import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { AuthForm } from './auth-form'

function render(props: Partial<ComponentProps<typeof AuthForm>>) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <AuthForm onSubmit={() => undefined} {...props} />
        </LanguageProvider>
    )
}

function invalidFieldIds(html: string) {
    return [...html.matchAll(/<input[^>]*>/g)]
        .map(match => match[0])
        .filter(tag => tag.includes('aria-invalid="true"'))
        .map(tag => /id="([^"]+)"/.exec(tag)?.[1])
        .filter((id): id is string => id !== undefined)
}

test('a refused email and password marks both fields, not the password alone', () => {
    const html = render({ credentialsRejected: true, error: m.auth_invalid_credentials() })

    expect(html).toContain(m.auth_invalid_credentials())
    expect(invalidFieldIds(html)).toHaveLength(2)
    expect(invalidFieldIds(html).some(id => id?.startsWith('auth-email-'))).toBe(true)
    expect(invalidFieldIds(html).some(id => id?.startsWith('auth-password-'))).toBe(true)
})

test('a server failure leaves the email valid', () => {
    const html = render({ error: m.api_request_failed() })

    expect(invalidFieldIds(html).some(id => id?.startsWith('auth-email-'))).toBe(false)
})
