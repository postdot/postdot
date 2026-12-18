import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(import.meta.dir, 'globals.css'), 'utf8')
const repoRoot = join(import.meta.dir, '../../../..')

describe('motion token contract', () => {
    test('shared motion tokens keep the calm enter and exit rhythm', () => {
        expect(css).toContain('--duration-fast: 120ms')
        expect(css).toContain('--duration-normal: 180ms')
        expect(css).toContain('--duration-exit: 120ms')
        expect(css).toContain('--ease-standard: cubic-bezier(0.25, 1, 0.5, 1)')
        expect(css).toContain('--ease-out-quart: cubic-bezier(0.165, 0.84, 0.44, 1)')
    })

    test('disclosures can reveal at their own height without clipping focus', () => {
        expect(css).toContain('interpolate-size: allow-keywords')
        expect(css).toContain('transition-behavior: allow-discrete')
        const closed = ruleBody(css, 'details::details-content')
        expect(closed).toContain('height: 0')
        expect(closed).toContain('overflow:')
        const open = ruleBody(css, 'details[open]::details-content')
        expect(open).toContain('height: auto')
        expect(open).toContain('overflow: visible')
    })

    test('purposeful entrance keyframes exist for shared surfaces', () => {
        for (const name of ['postdot-panel-in', 'postdot-step-in']) {
            expect(css).toContain(`@keyframes ${name}`)
        }
    })

    test('reduced motion collapses the tokens and stops animation', () => {
        const reducedMotion = ruleBody(css, '@media (prefers-reduced-motion: reduce)')
        expect(reducedMotion).toContain('--duration-fast: 0.01ms')
        expect(reducedMotion).toContain('--duration-normal: 0.01ms')
        expect(reducedMotion).toContain('--duration-exit: 0.01ms')
        expect(reducedMotion).toContain('animation-duration: 0.01ms !important')
        expect(reducedMotion).toContain('transition-duration: 0.01ms !important')
    })

    test('motion stays behind the accepted lazy boundary', () => {
        // ADR-116 accepts Motion for four scoped interactions, loaded only
        // through @postdot/ui/motion (LazyMotion + async domMax). The contract
        // keeps the runtime out of app manifests and out of every module
        // except the sanctioned wrapper in packages/ui/src/motion.
        const uiManifest = JSON.parse(
            readFileSync(join(repoRoot, 'packages/ui/package.json'), 'utf8')
        ) as { dependencies?: Record<string, string> }
        expect(Object.keys(uiManifest.dependencies ?? {})).toContain('motion')
        const webManifest = JSON.parse(
            readFileSync(join(repoRoot, 'apps/web/package.json'), 'utf8')
        ) as { dependencies?: Record<string, string> }
        expect(Object.keys(webManifest.dependencies ?? {})).not.toContain('motion')
        expect(Object.keys(webManifest.dependencies ?? {})).not.toContain('framer-motion')

        const wrapperDir = join(repoRoot, 'packages/ui/src/motion')
        for (const workspace of ['packages/ui', 'apps/web']) {
            for (const file of sourceFiles(join(repoRoot, workspace, 'src'))) {
                if (file.startsWith(wrapperDir)) continue
                const source = readFileSync(file, 'utf8')
                expect(
                    source,
                    `${workspace}/${file} imports a motion library directly`
                ).not.toMatch(/from\s+['"](?:framer-motion|motion)(?:\/|['"])/)
            }
        }
    })
})

/** The body of the first rule or at-rule starting at `selector`, brace matched. */
function ruleBody(source: string, selector: string): string {
    const start = source.indexOf(selector)
    if (start === -1) throw new Error(`Could not find ${selector}`)
    const open = source.indexOf('{', start)
    let depth = 0
    for (let index = open; index < source.length; index++) {
        if (source[index] === '{') depth++
        else if (source[index] === '}' && --depth === 0) return source.slice(open + 1, index)
    }
    throw new Error(`Unclosed block for ${selector}`)
}

function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) return sourceFiles(path)
        return entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [path] : []
    })
}
