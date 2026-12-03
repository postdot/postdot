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
    'devto',
    'x',
] as const

const providerNamePattern =
    /youtube|bluesky|mastodon|linkedin|facebook|instagram|discord|telegram|devto(?!ol)|\bdev\.to\b|twitter|\bx\.com\b|\bbsky\.(?:app|social)\b/i
// Match the single-letter provider only in provider-specific contexts. In shared UI,
// 'x' also denotes a coordinate or a drag axis.
const xProviderPattern =
    /(?:@postdot\/x|@iconify-icons\/logos\/x|(?:^|\/)providers\/x|\/publisher\/x)(?:[/'"`]|$)|(?:\bx|X)(?:Publisher|Callback|OAuth|ChannelProfile|PostText|Provider|Application|Connection|Runtime|Adapters)\w*|\w*(?:[kK]ind|[pP]rofile(?:Id)?|[pP]rovider(?:Id)?|[pP]latform|[cC]ontract(?:Id)?|[pP]ublisher|Id|\bid)\s*[!=]==?\s*['"]x['"]|['"]x['"]\s*[!=]==?\s*[\w.?]*(?:[kK]ind|[pP]rofile(?:Id)?|[pP]rovider(?:Id)?|[pP]latform|[cC]ontract(?:Id)?|[pP]ublisher|Id|\bid)\b|\bcase\s+['"]x['"]\s*:/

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
