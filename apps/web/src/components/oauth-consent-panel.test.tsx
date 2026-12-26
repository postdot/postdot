import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { ConsentClientIdentity, consentedCapabilities } from './oauth-consent-panel'

function render(props: {
    clientName: string
    clientHost: string | null
    redirectUriHost: string | null
    selfDeclared: boolean
}) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <ConsentClientIdentity {...props} />
        </LanguageProvider>
    )
}

test('a client named by its document shows the host it published beside the name', () => {
    const html = render({
        clientName: 'Claude',
        clientHost: 'claude.ai',
        redirectUriHost: 'claude.ai',
        selfDeclared: true,
    })
    expect(html).toContain('Claude')
    expect(html).toContain('claude.ai')
    expect(html).toContain(m.oauth_consent_name_self_declared_label())
})

test('a document that names itself after another product still shows its own host', () => {
    // The dangerous case: a document that names itself after a product people trust.
    const html = render({
        clientName: 'ChatGPT',
        clientHost: 'not-openai.example',
        redirectUriHost: 'not-openai.example',
        selfDeclared: true,
    })
    expect(html).toContain('not-openai.example')
    expect(html).toContain(m.oauth_consent_name_self_declared_label())
})

test('a client that registered itself shows the host it sends the browser back to', () => {
    // Dynamic registration is the path ChatGPT takes, and its name is not a fact
    // the installation can check. The redirect host is.
    const html = render({
        clientName: 'ChatGPT',
        clientHost: null,
        redirectUriHost: 'chatgpt.com',
        selfDeclared: true,
    })
    expect(html).toContain('ChatGPT')
    expect(html).toContain('chatgpt.com')
    expect(html).toContain(m.oauth_consent_name_self_declared_label())
})

test('a client registered by the installation shows its name without a source host', () => {
    const html = render({
        clientName: 'Gemini Enterprise',
        clientHost: null,
        redirectUriHost: null,
        selfDeclared: false,
    })
    expect(html).toContain('Gemini Enterprise')
    expect(html).not.toContain(m.oauth_consent_name_self_declared_label())
})

test('a client that asks to publish receives it only from the switch', () => {
    const detail = {
        defaultCapabilities: ['project:read', 'publication:manage', 'publication:dispatch'],
    }
    expect(consentedCapabilities(detail, false)).toEqual(['project:read', 'publication:manage'])
    expect(consentedCapabilities(detail, true)).toEqual([
        'project:read',
        'publication:manage',
        'publication:dispatch',
    ])
})
