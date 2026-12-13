import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'
import { installedProviders, providerRegistry } from '@/providers/registry'

import {
    ProviderApplicationForm,
    newProviderApplicationForm,
    type ProviderApplicationFormState,
} from './provider-application-form'
import {
    ApplicationPlatformCard,
    ApplicationPlatformPicker,
    applicationPlatforms,
    selectApplicationPlatform,
} from './provider-application-form-fields'

function noop() {}

function choosePlatform(
    form: ProviderApplicationFormState,
    providerId: string
): ProviderApplicationFormState {
    let next = form
    selectApplicationPlatform(value => {
        next = typeof value === 'function' ? value(next) : value
    }, providerRegistry.get(providerId)!)
    return next
}

function renderForm(form: ProviderApplicationFormState, editingId: string | null) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <ProviderApplicationForm
                editingId={editingId}
                form={form}
                onCancel={noop}
                onFormChange={noop}
                onSubmit={noop}
                pending={false}
                callbacks={{}}
            />
        </LanguageProvider>
    )
}

describe('platform picker', () => {
    test('every platform with an application names itself and says what it does', () => {
        const providers = applicationPlatforms()
        expect(providers.map(provider => provider.id).toSorted()).toEqual(
            installedProviders
                .filter(provider => provider.applicationProvider !== undefined)
                .map(provider => provider.id)
                .toSorted()
        )
        for (const provider of providers) {
            expect(provider.application?.label().trim()).not.toBe('')
            // A card without a subtitle would render an empty second line.
            expect(provider.application?.subtitle().trim()).not.toBe('')
        }
    })

    test('the grid is one radio group that marks the current platform only', () => {
        const html = renderToStaticMarkup(
            <LanguageProvider>
                <ApplicationPlatformPicker providerId="x" onSelect={noop} />
            </LanguageProvider>
        )
        expect(html).toContain('role="radiogroup"')
        expect(html.match(/role="radio"/g)).toHaveLength(applicationPlatforms().length)
        expect(html.match(/aria-checked="true"/g)).toHaveLength(1)
        // Roving tab index: tab enters the group once, on the chosen card.
        expect(html.match(/tabindex="0"/g)).toHaveLength(1)
        expect(html).toContain(m.provider_apps_provider_x_description())
        // Long subtitles wrap to a second line instead of being clipped mid-sentence.
        expect(html).toContain('line-clamp-2')
    })

    test('a chosen card carries the selection border and the check', () => {
        const html = renderToStaticMarkup(
            <ApplicationPlatformCard
                provider={providerRegistry.get('x')!}
                selected={true}
                tabIndex={0}
                onSelect={noop}
                onNavigate={noop}
            />
        )
        expect(html).toContain('data-selected="true"')
        expect(html).toContain('border-primary')
        expect(html).toContain('bg-surface-selected')
        expect(html.match(/<svg/g)).toHaveLength(1)
    })

    test('an unchosen card is quiet and not tabbable on its own', () => {
        const html = renderToStaticMarkup(
            <ApplicationPlatformCard
                provider={providerRegistry.get('x')!}
                selected={false}
                tabIndex={-1}
                onSelect={noop}
                onNavigate={noop}
            />
        )
        expect(html).not.toContain('data-selected')
        expect(html).not.toContain('border-primary')
        expect(html).toContain('tabindex="-1"')
        expect(html.match(/<svg/g)).toBeNull()
    })
})

describe('platform selection', () => {
    test('keeps what was typed when the platform does not change', () => {
        const form: ProviderApplicationFormState = {
            ...newProviderApplicationForm(),
            clientId: 'kept-client',
            clientSecret: 'kept-secret',
        }
        expect(choosePlatform(form, 'linkedin')).toBe(form)
    })

    test('starts over from the chosen platform, so no credential carries across', () => {
        const form: ProviderApplicationFormState = {
            ...newProviderApplicationForm(),
            clientId: 'linkedin-client',
            clientSecret: 'linkedin-secret',
        }
        const next = choosePlatform(form, 'bluesky')
        expect(next.providerId).toBe('bluesky')
        expect(next.clientId).toBe('')
        expect(next.clientSecret).toBe('')
        expect(next.oauthMode).toBe('loopback')
        expect(next.handleResolver).toBe('https://bsky.social')
    })

    test('switching platform turns off the switches the previous platform offered', () => {
        const form: ProviderApplicationFormState = {
            ...newProviderApplicationForm(),
            providerId: 'linkedin',
            quotePostsEnabled: true,
            meteredReadsEnabled: true,
            communityManagementEnabled: true,
            memberFeedReadEnabled: true,
        }
        const next = choosePlatform(form, 'x')
        expect(next.providerId).toBe('x')
        expect(next.quotePostsEnabled).toBe(false)
        expect(next.meteredReadsEnabled).toBe(false)
        expect(next.communityManagementEnabled).toBe(false)
        expect(next.memberFeedReadEnabled).toBe(false)
    })

    test('a platform without defaults keeps the public callback mode', () => {
        expect(choosePlatform(newProviderApplicationForm(), 'x').oauthMode).toBe('web')
    })
})

describe('provider application form', () => {
    test('creating starts on the platform step, before any credential field', () => {
        const html = renderForm(newProviderApplicationForm(), null)
        expect(html).toContain(`aria-label="${m.provider_apps_step_platform()}"`)
        expect(html.match(/aria-current="step"/g)).toHaveLength(1)
        expect(html).toContain(m.common_continue())
        expect(html).not.toContain(m.provider_apps_client_secret())
        expect(html).not.toContain(m.provider_apps_create())
    })

    test('the step that receives focus keeps a visible ring', () => {
        const html = renderForm(newProviderApplicationForm(), null)
        const activeLabel = html.match(/<span[^>]*aria-current="step"[^>]*>/)?.[0] ?? ''
        expect(activeLabel).toContain('focus:ring-2')
        expect(activeLabel).toContain('focus:outline-none')
    })

    test('editing stays one direct form with the platform fixed', () => {
        const html = renderForm(
            { ...newProviderApplicationForm(), providerId: 'x', name: 'Postdot production' },
            'application-1'
        )
        expect(html).not.toContain('aria-current')
        expect(html).not.toContain(m.common_continue())
        expect(html).not.toContain('role="radiogroup"')
        expect(html).toContain(m.provider_apps_x_quote_posts())
        expect(html).toContain(m.provider_apps_default())
        expect(html).toContain(m.provider_apps_save())
    })
})
