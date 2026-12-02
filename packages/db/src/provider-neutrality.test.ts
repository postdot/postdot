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

const providerImportPattern = new RegExp(
    `@postdot/(?:${builtInProviderNames.join('|')})\\b`,
    'i'
)
const providerNamePattern = new RegExp(
    `\\b(?:${builtInProviderNames.join('|')})(?:_[a-z0-9_]+)?\\b`,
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
    return source
        .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
        .replace(/\/\/[^\n]*/g, '')
}

describe('ADR-091 provider neutrality in packages/db/src', () => {
    test('shared database modules do not import or name specific built-in providers', () => {
        const violations: string[] = []
        for (const file of listSourceFiles(dbSrcDir)) {
            const rel = relative(dbSrcDir, file).replaceAll('\\', '/')
            const raw = readFileSync(file, 'utf8')
            const code = stripComments(raw)
            const allowed = allowedNonCommentMatches.get(rel) ?? []

            const lines = code.split('\n')
            for (const [index, line] of lines.entries()) {
                if (allowed.some(pattern => pattern.test(line))) continue
                if (providerImportPattern.test(line) || providerNamePattern.test(line)) {
                    violations.push(`${rel}:${index + 1}: ${line.trim()}`)
                }
            }
        }
        expect(violations).toEqual([])
    })
})
