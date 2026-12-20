import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { PublicationTargetEditor } from '@/components/publication-target-editor'
import { LanguageProvider } from '@/lib/i18n'

/**
 * The writing-help spark sits beside the channel headline label: rendered once, on the
 * headline field only, and never while the editor is read-only or disabled (the locked
 * channel case). The headline input keeps its own per-channel length limit.
 */

const profile = {
    id: 'profile-1',
    version: 1,
    contentSchema: {
        type: 'object',
        properties: {
            headline: { type: 'string', maxLength: 80 },
            body: { type: 'string', maxLength: 500 },
        },
    },
    fieldBindings: [
        { id: 'headline', semantic: 'headline', path: '/headline' },
        { id: 'body', semantic: 'primary_text', path: '/body' },
    ],
    capabilities: {
        revision: 'r1',
        textFields: [
            { bindingId: 'headline', acceptedSourceFormats: ['plain_text'], maxLength: 80 },
            { bindingId: 'body', acceptedSourceFormats: ['plain_text'], maxLength: 500 },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: { kind: 'manual' },
}

const spark = <span data-testid="assist-spark-slot">spark</span>

function renderEditor(options: { readonly readOnly?: boolean; readonly disabled?: boolean }) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <PublicationTargetEditor
                profile={profile}
                target={{ headline: 'Hello', body: 'World' }}
                onTargetChange={() => undefined}
                headlineAssist={spark}
                readOnly={options.readOnly ?? false}
                disabled={options.disabled ?? false}
                compact
            />
        </LanguageProvider>
    )
}

function occurrences(html: string, needle: string): number {
    return html.split(needle).length - 1
}

describe('PublicationTargetEditor headline writing help', () => {
    test('renders the spark once beside the headline field', () => {
        const html = renderEditor({})
        expect(occurrences(html, 'assist-spark-slot')).toBe(1)
        expect(html).toContain('Hello')
    })

    test('a read-only editor shows no spark', () => {
        expect(renderEditor({ readOnly: true })).not.toContain('assist-spark-slot')
    })

    test('a disabled editor shows no spark', () => {
        expect(renderEditor({ disabled: true })).not.toContain('assist-spark-slot')
    })
})
