import { afterEach, describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import {
    ApplyToComposerButton,
    ContinueInAssistantButton,
} from '@/components/composer-assistant-actions'
import {
    registerComposerBridgeComposer,
    type ComposerBridgeComposer,
} from '@/lib/composer-assistant-bridge'
import { LanguageProvider } from '@/lib/i18n'

/**
 * The bridge actions follow the composer: Apply renders only while an unlocked composer
 * for the same project is mounted, and Continue only when the composer says the
 * Assistant is available. Static markup covers the visibility contract; the click paths
 * (confirm-first, apply) are covered at the bridge store boundary.
 */

const cleanups: Array<() => void> = []
afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
})

function register(overrides: Partial<ComposerBridgeComposer> = {}) {
    cleanups.push(
        registerComposerBridgeComposer({
            projectId: 'project-1',
            unlocked: true,
            getBody: () => '',
            applyBody: () => undefined,
            ...overrides,
        })
    )
}

function renderApply(projectId?: string) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <ApplyToComposerButton text="Draft from the Assistant" projectId={projectId} />
        </LanguageProvider>
    )
}

describe('ApplyToComposerButton', () => {
    test('no button while no composer is mounted', () => {
        expect(renderApply('project-1')).not.toContain('Apply to composer')
    })

    test('the button shows for a mounted, unlocked composer of the same project', () => {
        register()
        expect(renderApply('project-1')).toContain('Apply to composer')
    })

    test('no button for a locked composer', () => {
        register({ unlocked: false })
        expect(renderApply('project-1')).not.toContain('Apply to composer')
    })

    test('no button when the composer belongs to another project', () => {
        register()
        expect(renderApply('project-2')).not.toContain('Apply to composer')
    })
})

describe('ContinueInAssistantButton', () => {
    test('hidden unless visible', () => {
        expect(
            renderToStaticMarkup(
                <LanguageProvider>
                    <ContinueInAssistantButton visible={false} onContinue={() => undefined} />
                </LanguageProvider>
            )
        ).not.toContain('Continue in Assistant')
    })

    test('shown when visible', () => {
        expect(
            renderToStaticMarkup(
                <LanguageProvider>
                    <ContinueInAssistantButton visible onContinue={() => undefined} />
                </LanguageProvider>
            )
        ).toContain('Continue in Assistant')
    })
})
