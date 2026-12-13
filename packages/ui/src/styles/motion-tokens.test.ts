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

    test('disclosures can reveal at their own height', () => {
        expect(css).toContain('interpolate-size: allow-keywords')
        expect(css).toContain('details::details-content')
        expect(css).toContain('transition-behavior: allow-discrete')
    })

    test('purposeful entrance keyframes exist for shared surfaces', () => {
        for (const name of [
            'postdot-panel-in',
            'postdot-step-in',
            'postdot-rise-in',
            'postdot-status-pulse',
        ]) {
            expect(css).toContain(`@keyframes ${name}`)
        }
    })

    test('reduced motion collapses the tokens and stops animation', () => {
        const reducedMotion = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
        expect(reducedMotion).toContain('--duration-fast: 0.01ms')
        expect(reducedMotion).toContain('--duration-normal: 0.01ms')
        expect(reducedMotion).toContain('--duration-exit: 0.01ms')
        expect(reducedMotion).toContain('animation-duration: 0.01ms !important')
        expect(reducedMotion).toContain('transition-duration: 0.01ms !important')
    })

    test('neither workspace reintroduces a motion library', () => {
        for (const workspace of ['packages/ui', 'apps/web']) {
            const manifest = JSON.parse(
                readFileSync(join(repoRoot, workspace, 'package.json'), 'utf8')
            ) as { dependencies?: Record<string, string> }
            expect(Object.keys(manifest.dependencies ?? {})).not.toContain('motion')
            expect(Object.keys(manifest.dependencies ?? {})).not.toContain('framer-motion')

            for (const file of sourceFiles(join(repoRoot, workspace, 'src'))) {
                const source = readFileSync(file, 'utf8')
                expect(source, `${workspace}/${file} imports a motion library`).not.toMatch(
                    /from\s+['"](?:framer-motion|motion)(?:\/|['"])/
                )
            }
        }
    })
})

function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) return sourceFiles(path)
        return entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [path] : []
    })
}
