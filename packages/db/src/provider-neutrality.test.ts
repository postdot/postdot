import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const dbSrcDir = import.meta.dir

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

const providerImportPattern = new RegExp(`@postdot/(?:${builtInProviderNames.join('|')})\\b`, 'i')
// Match inside identifiers too (hasYouTubeCheckpoint, youtube_upload_checkpoints);
// "devto" must not match "devtools".
const providerNamePattern = new RegExp(
    builtInProviderNames.map(name => (name === 'devto' ? 'devto(?!ol)' : name)).join('|'),
    'i'
)

// Existing user-facing validation copy in manual-outcome reconciliation; not a provider branch.
const allowedNonCommentMatches = new Map<string, readonly RegExp[]>([
    [
        'manual-store/publication-outcome-store.ts',
        [/Enter a valid provider message identifier and, for Bluesky, its CID/],
    ],
])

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

function findViolations(rel: string, raw: string): string[] {
    const allowed = allowedNonCommentMatches.get(rel) ?? []
    const violations: string[] = []
    for (const [index, line] of stripComments(raw).split('\n').entries()) {
        if (allowed.some(pattern => pattern.test(line))) continue
        if (providerImportPattern.test(line) || providerNamePattern.test(line)) {
            violations.push(`${rel}:${index + 1}: ${line.trim()}`)
        }
    }
    return violations
}

describe('ADR-091 provider neutrality in packages/db/src', () => {
    test('shared database modules do not import or name specific built-in providers', () => {
        const violations = listSourceFiles(dbSrcDir).flatMap(file =>
            findViolations(
                relative(dbSrcDir, file).replaceAll('\\', '/'),
                readFileSync(file, 'utf8')
            )
        )
        expect(violations).toEqual([])
    })

    test('the guard flags provider identifiers, tables, branches and imports', () => {
        const samples = [
            "import { profile } from '@postdot/youtube'",
            'const hasYouTubeCheckpoint = true',
            "sql.statement('select 1 from youtube_upload_checkpoints')",
            "if (provider === 'mastodon') return",
            "const url = 'https://bsky.app' // bluesky",
            "const link = 'https://www.linkedin.com/feed'",
        ]
        expect(samples.map(sample => findViolations('sample.ts', sample).length)).toEqual([
            1, 1, 1, 1, 0, 1,
        ])
        expect(findViolations('sample.ts', "const tools = 'devtools'")).toEqual([])
    })
})
