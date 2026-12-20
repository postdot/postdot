import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'

import { InboxAssistActions, InboxTriageResult, ReplyComposer } from './inbox-page'

function render(element: ReactNode) {
    return renderToStaticMarkup(<LanguageProvider>{element}</LanguageProvider>)
}

const noop = () => undefined

beforeAll(() => {
    GlobalRegistrator.register()
})

afterAll(() => {
    GlobalRegistrator.unregister()
})

describe('InboxTriageResult', () => {
    test('shows the category, priority, needs-reply flag and one-line summary', () => {
        const html = render(
            <InboxTriageResult
                result={{
                    mode: 'triage',
                    category: 'question',
                    needsReply: true,
                    priority: 'high',
                    summary: 'Asks about podcast plans.',
                    reply: null,
                }}
            />
        )
        expect(html).toContain('aria-label="Assistant triage"')
        expect(html).toContain('Question')
        expect(html).toContain('High priority')
        expect(html).toContain('Needs reply')
        expect(html).toContain('Asks about podcast plans.')
    })

    test('omits the needs-reply flag and empty summary when there is nothing to show', () => {
        const html = render(
            <InboxTriageResult
                result={{
                    mode: 'triage',
                    category: 'spam',
                    needsReply: false,
                    priority: 'low',
                    summary: '',
                    reply: null,
                }}
            />
        )
        expect(html).toContain('Spam')
        expect(html).toContain('Low priority')
        expect(html).not.toContain('Needs reply')
    })
})

describe('InboxAssistActions', () => {
    test('labels stay put while pending; only aria-busy moves', () => {
        const idle = render(
            <InboxAssistActions onDraftReply={noop} onTriage={noop} pendingMode={null} />
        )
        const pending = render(
            <InboxAssistActions onDraftReply={noop} onTriage={noop} pendingMode="triage" />
        )
        expect(idle).toContain('Triage')
        expect(idle).toContain('Draft reply')
        expect(idle).not.toContain('aria-busy="true"')
        expect(pending).toContain('Triage')
        expect(pending).toContain('Draft reply')
        expect(pending).toContain('aria-busy="true"')
        expect(pending).toContain('disabled')
    })
})

describe('ReplyComposer', () => {
    test('a drafted reply pre-fills the composer for review, unsent', () => {
        const html = render(
            <ReplyComposer
                initialText="Thanks for asking. Podcasts are on the roadmap."
                onCancel={noop}
                onSend={noop}
                sending={false}
                state={{ error: null }}
            />
        )
        expect(html).toContain('Thanks for asking. Podcasts are on the roadmap.')
        expect(html).toContain('Send reply')
    })

    test('without a draft the composer opens empty', () => {
        const html = render(
            <ReplyComposer onCancel={noop} onSend={noop} sending={false} state={{ error: null }} />
        )
        expect(html).toContain('Write your reply')
        expect(html).not.toContain('Podcasts are on the roadmap')
    })
})
