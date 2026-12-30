import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { parseSync } from 'oxc-parser'

export const builtInProviderNames = [
    'youtube',
    'bluesky',
    'mastodon',
    'linkedin',
    'facebook',
    'instagram',
    'discord',
    'telegram',
    'dailydev',
    'devto',
    'ghost',
    'hashnode',
    'wordpress',
    'misskey',
    'pixelfed',
    'reddit',
    'medium',
    'slack',
    'matrix',
    'discourse',
    'pinterest',
    'micropub',
    'threads',
    'x',
    'tiktok',
    'lemmy',
    'nostr',
] as const

// 'medium' is scoped like 'threads': the bare word also names date styles and effort levels.
const providerNamePattern =
    /youtube|lemmy|tiktok|bluesky|mastodon|pixelfed|linkedin|facebook|instagram|discord|telegram|threads(?=Publisher|Fetcher|OAuth|ChannelProfile|Connection|Provider|Adapters|Runtime|Worker)|@postdot\/threads|\/providers\/threads|publisher\/threads|['"]threads['"]|devto(?!ol)|\bdev\.to\b|dailydev|\bdaily\.dev\b|twitter|\bx\.com\b|\bbsky\.(?:app|social)\b|pinterest|reddit|nostr|medium(?=Publisher|Fetcher|ChannelProfile|Connection|Provider|Adapters|Runtime|Worker)|@postdot\/medium|\/providers\/medium|publisher\/medium/i
// Match the single-letter provider only in provider-specific contexts. In shared UI,
// 'x' also denotes a coordinate or a drag axis.
const providerFieldWords = [
    'kind',
    'profile(?:Id)?',
    'provider(?:Id)?',
    'platform',
    'contract(?:Id)?',
    'publisher',
]
const providerField = `(?:${providerFieldWords
    .map(word => `[${word[0]}${word[0]!.toUpperCase()}]${word.slice(1)}`)
    .join('|')}|Id|\\bid)`
const xProviderPattern = new RegExp(
    [
        String.raw`(?:@postdot\/x|@iconify-icons\/logos\/x|(?:^|\/)providers\/x|\/publisher\/x)(?:[/'"\`]|$)`,
        String.raw`(?:\bx|X)(?:Publisher|Callback|OAuth|ChannelProfile|PostText|Provider|Application|Connection|Runtime|Adapters)\w*`,
        String.raw`\w*${providerField}\s*[!=]==?\s*['"]x['"]`,
        String.raw`['"]x['"]\s*[!=]==?\s*[\w.?]*${providerField}\b`,
        String.raw`\bcase\s+['"]x['"]\s*:`,
    ].join('|')
)

export function findProviderViolations(
    file: string,
    source: string,
    allowed: readonly RegExp[] = []
): string[] {
    const { comments, errors } = parseSync(file, source)
    if (errors.length > 0) return errors.map(error => `${file}: ${error.message}`)

    // Mask comments without changing line numbers or treating URLs and JSX text as comments.
    let code = ''
    let offset = 0
    for (const comment of comments) {
        code += source.slice(offset, comment.start)
        code += source.slice(comment.start, comment.end).replace(/[^\n]/g, ' ')
        offset = comment.end
    }
    code += source.slice(offset)

    const violations: string[] = []
    for (const [index, raw] of code.split('\n').entries()) {
        const line = allowed.reduce((text, pattern) => text.replace(pattern, ''), raw)
        if (providerNamePattern.test(line) || xProviderPattern.test(line)) {
            violations.push(`${file}:${index + 1}: ${line.trim()}`)
        }
    }
    return violations
}

export function scanProviderNeutrality(
    root: string,
    excluded: (relativePath: string) => boolean,
    allowedMatches: ReadonlyMap<string, readonly RegExp[]> = new Map()
): string[] {
    function scan(relativeDir: string): string[] {
        return readdirSync(join(root, relativeDir), { withFileTypes: true }).flatMap(entry => {
            const file = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
            if (excluded(file)) return []
            if (entry.isDirectory()) return scan(file)
            if (
                !/\.[cm]?[jt]sx?$/.test(file) ||
                /\.(?:test|stories|typecheck)\.[jt]sx?$/.test(file)
            )
                return []
            return findProviderViolations(
                file,
                readFileSync(join(root, file), 'utf8'),
                allowedMatches.get(file)
            )
        })
    }

    return scan('')
}
