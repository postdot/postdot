import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import {
    builtInProviderNames,
    scanProviderNeutrality,
} from '../../../../../scripts/provider-neutrality'
import {
    composeConfirmedReceiptReader,
    createPostPublishCheckSchedulers,
    type PostPublishCheck,
} from './post-publish-checks'

const apiSrc = join(import.meta.dir, '../..')
const webSrc = join(apiSrc, '../../web/src')

const apiComposition = new Set([
    'app.ts',
    'config.ts',
    'index.ts',
    'providers/analytics-collector.ts',
    'providers/analytics-metrics.ts',
    'providers/application-presentation.ts',
    'providers/comments-readers.ts',
    'providers/diagnostic-hosts.ts',
    'providers/edit-registry.ts',
    'providers/engagement-registry.ts',
    'providers/operation-exclusions.ts',
    'providers/connection-forms.ts',
    'providers/connection-links.ts',
    'providers/history-registry.ts',
    // How people name each network, and what it asks before its link: data like the registry.
    'providers/network-words.ts',
    'providers/operation-registry.ts',
    'providers/pin-registry.ts',
    'providers/post-engagement-registry.ts',
    'providers/project-routes.ts',
    'providers/public-account-registry.ts',
    'providers/registry.ts',
    'providers/removal-registry.ts',
    'providers/routes.ts',
    'providers/worker-context.ts',
    // The share pages' provider-mark table is composition data like the
    // registry: it names providers in one owned place (the same role
    // apps/web's identity-logos.ts plays for the Studio) while the share
    // routes and page only call its neutral lookup functions.
    'modules/share/marks.ts',
    // The demo seed is sample composition data: it creates named sample
    // channels through the public API while the demo service stays neutral
    // and only receives opaque channel keys and endpoints.
    'modules/demo/seed.ts',
])

// Generated localization catalogs contain provider copy and message identifiers.
const generatedWebDirs = new Set(['locales', 'paraglide'])

const webComposition = new Set([
    'providers/api.ts',
    'providers/application-settings.ts',
    'providers/connection-callbacks.ts',
    'providers/dispatch-example.ts',
    'providers/editor-dialects.ts',
    'providers/identity-logos.ts',
    // The lightweight identity table is composition data like the registry:
    // it names providers in one owned place while shared modules only call
    // the neutral lookup functions.
    'providers/meta.ts',
    'providers/registry.ts',
])

const providerDirs = new Set<string>(builtInProviderNames.map(name => `providers/${name}`))

function isProviderOwned(path: string) {
    return providerDirs.has(path) || path.split('/').at(-1) === '__tests__'
}

describe('ADR-091 provider neutrality in shared application source', () => {
    test('shared API modules do not import or name specific built-in providers', () => {
        expect(
            scanProviderNeutrality(
                apiSrc,
                path => apiComposition.has(path) || isProviderOwned(path)
            )
        ).toEqual([])
    })

    test('shared Studio modules do not import or name specific built-in providers', () => {
        expect(
            scanProviderNeutrality(
                webSrc,
                path =>
                    generatedWebDirs.has(path) || webComposition.has(path) || isProviderOwned(path)
            )
        ).toEqual([])
    })

    test('post-publish check contract composes receipt readers and schedulers for any provider', async () => {
        const processed: string[] = []
        let dueAt: number | null = 1_000
        let markChecked: (() => void) | undefined
        const checked = new Promise<void>(resolve => {
            markChecked = resolve
        })
        const syntheticCheck: PostPublishCheck = {
            kind: 'synthetic-video-processing',
            readConfirmedReceipt: async (projectId, jobId) =>
                projectId === 'proj_1' && jobId === 'job_1'
                    ? {
                          type: 'published',
                          externalId: 'vid_123',
                          externalUrl: 'https://example.test/v/vid_123',
                      }
                    : null,
            getNextEventAt: async () => dueAt,
            processDueEvent: async () => {
                processed.push('checked')
                dueAt = null
                markChecked?.()
                return true
            },
        }

        const reader = composeConfirmedReceiptReader([
            {
                kind: 'no-receipt-check',
                getNextEventAt: async () => null,
                processDueEvent: async () => false,
            },
            syntheticCheck,
        ])
        expect(reader).toBeDefined()
        expect(await reader!('proj_1', 'job_1')).toEqual({
            type: 'published',
            externalId: 'vid_123',
            externalUrl: 'https://example.test/v/vid_123',
        })
        expect(await reader!('proj_1', 'job_other')).toBeNull()

        const schedulers = createPostPublishCheckSchedulers([syntheticCheck], {
            now: () => 2_000,
            pollIntervalMs: 30_000,
        })
        expect(schedulers).toHaveLength(1)
        await schedulers[0]!.start()
        try {
            await checked
            expect(processed).toEqual(['checked'])
        } finally {
            await schedulers[0]!.stop()
        }
    })
})
