import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import {
    composeConfirmedReceiptReader,
    createPostPublishCheckSchedulers,
    type PostPublishCheck,
} from './post-publish-checks'

const modulesDir = join(import.meta.dir, '..')
const sharedModuleSubdirs = ['workflow', 'media'] as const

const builtInProviderNames = [
    'youtube',
    'bluesky',
    'mastodon',
    'linkedin',
    'facebook',
    'instagram',
    'discord',
    'telegram',
    'devto',
] as const

const providerImportPattern = new RegExp(
    `(?:@postdot/|providers/)(?:${builtInProviderNames.join('|')})\\b`,
    'i'
)
// Match inside identifiers too (hasYouTubeCheckpoint, youtube_upload_checkpoints);
// "devto" must not match "devtools".
const providerNamePattern = new RegExp(
    builtInProviderNames.map(name => (name === 'devto' ? 'devto(?!ol)' : name)).join('|'),
    'i'
)

function listSourceFiles(dir: string): string[] {
    const entries = readdirSync(dir, { withFileTypes: true })
    const files: string[] = []
    for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
            if (entry.name === '__tests__') continue
            files.push(...listSourceFiles(fullPath))
            continue
        }
        if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue
        files.push(fullPath)
    }
    return files
}

function stripComments(source: string): string {
    return (
        source
            .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
            // Keep URLs such as https://provider.example inside strings.
            .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    )
}

describe('ADR-091 provider neutrality in shared workflow and media modules', () => {
    test('shared workflow and media modules do not import or name specific built-in providers', () => {
        const violations: string[] = []
        for (const subdir of sharedModuleSubdirs) {
            for (const file of listSourceFiles(join(modulesDir, subdir))) {
                const rel = relative(modulesDir, file).replaceAll('\\', '/')
                const code = stripComments(readFileSync(file, 'utf8'))
                const lines = code.split('\n')
                for (const [index, line] of lines.entries()) {
                    if (providerImportPattern.test(line) || providerNamePattern.test(line)) {
                        violations.push(`${rel}:${index + 1}: ${line.trim()}`)
                    }
                }
            }
        }
        expect(violations).toEqual([])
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
