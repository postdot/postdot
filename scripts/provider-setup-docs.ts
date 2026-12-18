import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { facebookSetup } from '../apps/api/src/providers/facebook/setup'
import { instagramSetup } from '../apps/api/src/providers/instagram/setup'
import { linkedinSetup } from '../apps/api/src/providers/linkedin/setup'
import { pinterestSetup } from '../apps/api/src/providers/pinterest/setup'
import { redditSetup } from '../apps/api/src/providers/reddit/setup'
import type { ProviderSetupDeclaration } from '../apps/api/src/providers/setup/types'
import { threadsSetup } from '../apps/api/src/providers/threads/setup'
import { tiktokSetup } from '../apps/api/src/providers/tiktok/setup'
import { xSetup } from '../apps/api/src/providers/x/setup'
import { youtubeSetup } from '../apps/api/src/providers/youtube/setup'

/**
 * The per-platform guides and Studio's setup checklist tell an operator the
 * same steps, so the facts a platform owns — the callback the installation
 * serves, the scopes its package requests, and where the platform's review
 * stands — are generated from the provider module that declares them
 * ([ADR-091](../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)).
 *
 * Run `bun scripts/provider-setup-docs.ts` after changing a declaration, and
 * `bun scripts/provider-setup-docs.ts --check` to verify the guides match.
 */
export const setupDocsDeclarations: readonly ProviderSetupDeclaration[] = [
    linkedinSetup,
    xSetup,
    facebookSetup,
    instagramSetup,
    youtubeSetup,
    threadsSetup,
    tiktokSetup,
    pinterestSetup,
    redditSetup,
]

const guidesDirectory = join(
    import.meta.dir,
    '..',
    'apps/docs/content/docs/(guides)/(studio)/providers'
)

export const setupDocsStart = '{/* provider-setup:start */}'
export const setupDocsEnd = '{/* provider-setup:end */}'

function reviewLine(declaration: ProviderSetupDeclaration): string {
    switch (declaration.review) {
        case 'required':
            return 'An organization page waits for the platform to review the application. A member profile connects before that review.'
        case 'conditional':
            return 'Assets you manage connect now. Assets you do not manage need the platform’s review first.'
        default:
            return 'No review stands between the application and a connection.'
    }
}

/**
 * The block a platform's guide carries. It states the redirect path the
 * installation serves, every scope its package requests, and the review
 * boundary, so a guide cannot list a step Studio has dropped.
 */
export function renderSetupSection(declaration: ProviderSetupDeclaration): string {
    const callback =
        declaration.callbackPath === null
            ? 'The platform’s own flow issues the token, so this installation serves no redirect for it.'
            : `\`https://postdot.example${declaration.callbackPath}\` — replace the origin with this deployment’s public address.`
    const scopes = declaration.scopes.map(scope => `\`${scope}\``).join(', ')
    return [
        setupDocsStart,
        '',
        '## Same steps in Studio',
        '',
        'Studio lists this platform under **Settings > Platforms > Setup checklist** with',
        'the callback to register, each scope to enable and one state word for what is',
        'left. The scopes below are the ones this package requests at runtime, so the',
        'guide and Studio cannot disagree.',
        '',
        `- Callback: ${callback}`,
        `- Scopes: ${scopes}`,
        `- Review: ${reviewLine(declaration)}`,
        '- Test: **Test this setup** asks the platform the cheapest question it allows,',
        '  or `postdot providers test <provider>`',
        '',
        setupDocsEnd,
    ].join('\n')
}

export interface SetupDocsDrift {
    readonly guide: string
    readonly file: string
    readonly reason: 'missing-guide' | 'missing-block' | 'stale-block'
}

function blockFrom(content: string): string | null {
    const start = content.indexOf(setupDocsStart)
    const end = content.indexOf(setupDocsEnd)
    if (start < 0 || end < start) return null
    return content.slice(start, end + setupDocsEnd.length)
}

/** Every guide that does not carry the block its declaration renders today. */
export function setupDocsDrift(): readonly SetupDocsDrift[] {
    const drift: SetupDocsDrift[] = []
    for (const declaration of setupDocsDeclarations) {
        const file = join(guidesDirectory, `${declaration.guide}.mdx`)
        if (!existsSync(file)) {
            drift.push({ guide: declaration.guide, file, reason: 'missing-guide' })
            continue
        }
        const content = readFileSync(file, 'utf8')
        const block = blockFrom(content)
        if (block === null) {
            drift.push({ guide: declaration.guide, file, reason: 'missing-block' })
            continue
        }
        if (block !== renderSetupSection(declaration)) {
            drift.push({ guide: declaration.guide, file, reason: 'stale-block' })
        }
    }
    return drift
}

/** Rewrites each guide's block, adding it at the end when it is absent. */
export function syncSetupDocs(): readonly string[] {
    const written: string[] = []
    for (const declaration of setupDocsDeclarations) {
        const file = join(guidesDirectory, `${declaration.guide}.mdx`)
        if (!existsSync(file)) continue
        const content = readFileSync(file, 'utf8').trimEnd()
        const section = renderSetupSection(declaration)
        const block = blockFrom(content)
        const next =
            block === null ? `${content}\n\n${section}\n` : content.replace(block, section) + '\n'
        if (next !== `${content}\n`) {
            writeFileSync(file, next, 'utf8')
            written.push(file)
        }
    }
    return written
}

if (import.meta.main) {
    const check = process.argv.includes('--check')
    if (check) {
        const drift = setupDocsDrift()
        if (drift.length > 0) {
            for (const item of drift) console.error(`${item.reason}: ${item.guide} (${item.file})`)
            console.error('Run `bun scripts/provider-setup-docs.ts` to rewrite the guides.')
            process.exit(1)
        }
        console.log('Provider guides match the setup declarations')
    } else {
        const written = syncSetupDocs()
        console.log(`Updated ${written.length} provider guides`)
    }
}
