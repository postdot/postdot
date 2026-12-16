import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { AuthForm, type AuthFormValues } from './auth-form'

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

test('a server failure marks no field, because it blames neither email nor password', () => {
    const html = render({ error: m.api_request_failed() })

    expect(invalidFieldIds(html)).toHaveLength(0)
})

test('the browser never runs its own validation over the page', () => {
    // Without noValidate the browser raises its own-language bubble and blocks the
    // submit before Studio can answer beside the field (QA1A-1, ADR-103 §1).
    expect(/<form[^>]*novalidate/i.test(render({}))).toBe(true)
})

test('the message slot is on the page before anything goes wrong', () => {
    // A message that inserts itself moves the field, the eye toggle and the button
    // under the pointer that asked for it (QA1A-2).
    expect(render({})).toContain('data-auth-message-slot="true"')
    expect(render({ error: m.auth_invalid_credentials() })).toContain(
        'data-auth-message-slot="true"'
    )
})

// A submit is the one interaction the DOM test environment can drive faithfully, and
// it is the one that decides whether the form blocks or answers.
beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(() => {
    GlobalRegistrator.unregister()
    // Bun shares one process across test files; leave no React act flag behind.
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

let mounted: { readonly container: HTMLElement; readonly root: Root } | null = null
let submitted: AuthFormValues | undefined

beforeEach(() => {
    submitted = undefined
})

afterEach(async () => {
    if (mounted === null) return
    const { container, root } = mounted
    await act(async () => root.unmount())
    container.remove()
    mounted = null
})

async function mount(props: Partial<ComponentProps<typeof AuthForm>> = {}) {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    mounted = { container, root }
    await act(async () =>
        root.render(
            <LanguageProvider>
                <AuthForm
                    onSubmit={values => {
                        submitted = values
                    }}
                    {...props}
                />
            </LanguageProvider>
        )
    )
    return container
}

async function submit(container: HTMLElement) {
    const form = container.querySelector('form')
    if (form === null) throw new Error('No form')
    await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
}

function displayedErrors(container: HTMLElement) {
    return [...container.querySelectorAll('[data-slot="field-error"]')].map(
        node => node.textContent ?? ''
    )
}

function field(container: HTMLElement, idPrefix: string) {
    const input = container.querySelector<HTMLInputElement>(`input[id^="${idPrefix}"]`)
    if (input === null) throw new Error(`No ${idPrefix} input`)
    return input
}

test('the mounted form opts out of the browser validation too', async () => {
    const container = await mount()

    expect(container.querySelector('form')?.noValidate).toBe(true)
})

test('an empty submit explains each field in the product’s words and sends nothing', async () => {
    const container = await mount()

    await submit(container)

    expect(displayedErrors(container)).toEqual([
        m.auth_email_required(),
        m.auth_password_required(),
    ])
    expect(submitted).toBeUndefined()
    // The first mistake takes focus, so the correction starts where the work is.
    expect(document.activeElement).toBe(field(container, 'auth-email-'))
    expect(field(container, 'auth-email-').getAttribute('aria-invalid')).toBe('true')
    expect(field(container, 'auth-email-').getAttribute('aria-describedby')).not.toBeNull()
    expect(field(container, 'auth-password-').getAttribute('aria-invalid')).toBe('true')
})

test('a new account also states the missing name and the bootstrap token', async () => {
    const container = await mount({ mode: 'sign-up', showBootstrapToken: true })

    await submit(container)

    expect(displayedErrors(container)).toContain(m.auth_name_required())
    expect(displayedErrors(container)).toContain(m.auth_setup_invalid_bootstrap_token())
    expect(submitted).toBeUndefined()
    expect(document.activeElement).toBe(field(container, 'auth-name-'))
})
