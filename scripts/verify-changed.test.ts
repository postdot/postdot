import { describe, expect, test } from 'bun:test'

import { parseArguments, planVerification, type PlanInput, type Workspace } from './verify-changed'

const workspaces: Workspace[] = [
    { name: '@postdot/api', directory: 'apps/api', scripts: ['format', 'lint', 'test'] },
    { name: '@postdot/docs', directory: 'apps/docs', scripts: ['format', 'lint', 'typecheck'] },
    { name: '@postdot/web', directory: 'apps/web', scripts: ['format', 'lint', 'test'] },
    { name: '@postdot/auth', directory: 'packages/auth', scripts: ['test'] },
    { name: '@postdot/core', directory: 'packages/core', scripts: ['test'] },
    { name: '@postdot/db', directory: 'packages/db', scripts: ['test'] },
    { name: '@postdot/mastodon', directory: 'packages/mastodon', scripts: ['test'] },
]

const specs = [
    'e2e/access-219-password-reset.spec.ts',
    'e2e/extension.spec.ts',
    'e2e/publication-remote-actions.spec.ts',
    'e2e/web-314-editor-access-state.spec.ts',
]

function plan(paths: string[], overrides: Partial<PlanInput> = {}) {
    return planVerification({
        paths,
        workspaces,
        specs,
        scriptTests: ['scripts/e2e-affected.test.ts', 'scripts/studio-cloudflare/worker.test.ts'],
        ...overrides,
    })
}

const commands = (result: ReturnType<typeof plan>) =>
    result.steps.map(step => step.command.join(' '))

describe('verify:changed path classification', () => {
    test('no change proves nothing', () => {
        expect(plan([])).toMatchObject({ kind: 'empty', steps: [] })
    })

    test('prose and agent guidance only run spelling and whitespace checks', () => {
        const result = plan([
            'AGENT.md',
            '.agents/skills/postdot-testing/SKILL.md',
            '.autonomos/worklogs/note.md',
            'skills-lock.json',
        ])
        expect(result.kind).toBe('documentation')
        expect(commands(result)).toEqual([
            expect.stringMatching(/^bunx cspell lint .* AGENT\.md/),
            'git diff --check HEAD',
        ])
        expect(result.deferred).toEqual([])
    })

    test('a deleted document is not handed to the spelling check', () => {
        const result = plan(['docs/old.md'], { deleted: ['docs/old.md'] })
        expect(commands(result)).toEqual(['git diff --check HEAD'])
    })

    test('the documentation site gets its workspace checks but no browser scenario', () => {
        const result = plan(['apps/docs/content/docs/guides/first-post.mdx'])
        expect(commands(result)).toContain('bunx turbo run format lint --filter=@postdot/docs')
        expect(commands(result)).toContain(
            'bunx turbo run typecheck test --filter=...@postdot/docs'
        )
        expect(commands(result).some(command => command.includes('playwright'))).toBe(false)
        expect(result.deferred.some(item => item.includes('browser'))).toBe(false)
    })

    test('a workspace source or Turbo config runs the root Turbo input guard', () => {
        const scriptTests = ['scripts/turbo-global-inputs.test.ts']
        const guard = 'bun test ./scripts/turbo-global-inputs.test.ts'
        expect(commands(plan(['apps/docs/vite.config.ts'], { scriptTests }))).toContain(guard)
        expect(commands(plan(['apps/docs/turbo.json'], { scriptTests }))).toContain(guard)
        expect(
            commands(plan(['apps/docs/content/docs/guides/first-post.mdx'], { scriptTests }))
        ).not.toContain(guard)
    })

    test('a provider package checks itself and its dependents without PostgreSQL', () => {
        const result = plan(['packages/mastodon/src/removal.ts'])
        expect(result.kind).toBe('targeted')
        expect(commands(result)).toContain('bunx turbo run format lint --filter=@postdot/mastodon')
        expect(commands(result)).toContain(
            'bunx turbo run typecheck test --filter=...@postdot/mastodon'
        )
        expect(result.steps.some(step => step.postgres)).toBe(false)
        expect(result.deferred).toContain(
            'PostgreSQL unit tests (postgres job): no persistence or SQL change'
        )
    })

    test('a persistence change adds the PostgreSQL suites CI runs on that engine', () => {
        const result = plan(['packages/db/src/publication-remote-removal-store.ts'])
        const postgres = result.steps.filter(step => step.postgres)
        expect(postgres.map(step => step.cwd)).toEqual(['packages/db', 'packages/auth', 'apps/api'])
        expect(postgres.every(step => step.command.join(' ') === 'bun test')).toBe(true)
        // packages/db feeds every scenario, so the matrix is CI's job.
        expect(result.deferred.some(item => item.startsWith('full browser matrix'))).toBe(true)
    })

    test('an SQL file anywhere triggers the PostgreSQL proof', () => {
        const result = plan(['apps/api/src/modules/analytics/report.sql'])
        expect(result.steps.some(step => step.postgres)).toBe(true)
    })

    test('Studio changes add the icon button check and the affected scenarios', () => {
        const result = plan(['apps/web/src/routes/login.tsx'])
        expect(commands(result)).toContain('bun run scripts/check-icon-buttons.ts')
        const e2e = result.steps.find(step => step.command.includes('playwright'))
        expect(e2e?.command.slice(0, 4)).toEqual(['bunx', 'playwright', 'test', '--workers=1'])
        expect(e2e?.reasons.join('\n')).toContain('identity-and-recovery')
        expect(result.deferred).toContain('the other browser scenarios (e2e jobs)')
    })

    test('runs the extension scenario by its own command, without Studio alone', () => {
        const commands = (paths: string[]) => plan(paths).steps.map(step => step.command.join(' '))
        const alone = commands(['e2e/extension.spec.ts'])
        expect(alone).toContain('bun run test:e2e:extension')
        expect(alone.some(command => command.startsWith('bunx playwright'))).toBe(false)
        const both = commands(['e2e/extension.spec.ts', 'e2e/publication-remote-actions.spec.ts'])
        expect(both).toContain(
            'bunx playwright test --workers=1 e2e/publication-remote-actions.spec.ts'
        )
    })

    test('a changed spec runs itself on one worker against the production build', () => {
        const result = plan(['e2e/publication-remote-actions.spec.ts'])
        expect(commands(result)).toContain('bun run --cwd apps/web build')
        const e2e = result.steps.find(step => step.command.includes('playwright'))
        expect(e2e?.env).toEqual({ POSTDOT_E2E_PRODUCTION_WEB: 'true' })
        expect(e2e?.command).toEqual([
            'bunx',
            'playwright',
            'test',
            '--workers=1',
            'e2e/publication-remote-actions.spec.ts',
        ])
        expect(commands(result)).toContain('bunx tsc --noEmit')
    })

    test('a shared E2E helper defers the matrix but still runs the edited specs', () => {
        const result = plan(['e2e/support/route.ts', 'e2e/web-314-editor-access-state.spec.ts'])
        const e2e = result.steps.find(step => step.command.includes('playwright'))
        expect(e2e?.command.at(-1)).toBe('e2e/web-314-editor-access-state.spec.ts')
        expect(result.deferred.some(item => item.includes('--e2e-full'))).toBe(true)
    })

    test('--no-e2e and --e2e-full change only the browser step', () => {
        expect(
            plan(['e2e/publication-remote-actions.spec.ts'], { includeE2e: false }).steps.some(
                step => step.command.includes('playwright')
            )
        ).toBe(false)
        const full = plan(['e2e/support/route.ts'], { fullE2e: true })
        expect(commands(full)).toContain('bunx playwright test --workers=1')
        expect(commands(full)).toContain(
            'bunx playwright test --workers=1 e2e/editor-experiment.spec.ts'
        )
    })

    test('a changed script runs its own test, a directory script runs its siblings', () => {
        expect(commands(plan(['scripts/e2e-affected.ts']))).toContain(
            'bun test ./scripts/e2e-affected.test.ts'
        )
        expect(commands(plan(['scripts/studio-cloudflare/build.ts']))).toContain(
            'bun test ./scripts/studio-cloudflare/worker.test.ts'
        )
    })

    test('i18n scripts are proven through the Studio workspace that runs them', () => {
        const result = plan(['scripts/i18n-coverage.ts'])
        expect(commands(result)).toContain('bunx turbo run typecheck test --filter=...@postdot/web')
    })

    test('changed messages are compared with the base, alone or in a broad change', () => {
        for (const paths of [
            ['apps/web/messages/fr.json'],
            ['apps/web/messages/fr.json', 'cspell.json'],
        ])
            expect(commands(plan(paths))[0]).toStartWith(
                'bun run scripts/i18n-copy-length.ts --compare-base'
            )
    })

    test('dependency, task graph and gate files run the whole static and unit proof', () => {
        for (const path of [
            'bun.lock',
            'turbo.json',
            'oxlint.config.ts',
            '.github/workflows/ci.yml',
        ]) {
            const result = plan([path, 'apps/api/src/app.ts'])
            expect(result.kind).toBe('broad')
            expect(commands(result).slice(0, 2)).toEqual([
                'bun run check:quick',
                'bun run test:unit',
            ])
        }
    })

    test('a broad change still runs the scenarios it edits', () => {
        const result = plan(['package.json', 'e2e/publication-remote-actions.spec.ts'])
        expect(result.kind).toBe('broad')
        expect(commands(result)).toContain(
            'bunx playwright test --workers=1 e2e/publication-remote-actions.spec.ts'
        )
        expect(commands(result).at(-1)).toBe('git diff --check HEAD')
    })

    test('an unmapped path falls back to the broad proof instead of being skipped', () => {
        const result = plan(['tools/new-generator.ts'])
        expect(result.kind).toBe('broad')
        expect(result.summary).toContain('tools/new-generator.ts')
    })

    test('integrations mirror their own workflow', () => {
        expect(commands(plan(['integrations/n8n/nodes/Postdot.node.ts']))).toEqual(
            expect.arrayContaining([
                'npm --prefix integrations run typecheck',
                'npm --prefix integrations run lint',
            ])
        )
    })

    test('whitespace is checked against the merge base when one is given', () => {
        expect(commands(plan(['AGENT.md'], { diffBase: 'abc123' }))).toContain(
            'git diff --check abc123'
        )
    })

    test('the build, budget and recovery are always left to CI for code changes', () => {
        const result = plan(['packages/core/src/index.ts'])
        expect(result.deferred).toEqual(
            expect.arrayContaining([
                'production build and anonymous JavaScript budget (build job)',
                'production image backup and restore (recovery job)',
            ])
        )
    })
})

describe('verify:changed arguments', () => {
    test('defaults to origin/main and runs the plan', () => {
        expect(parseArguments([])).toEqual({
            base: 'origin/main',
            paths: undefined,
            planOnly: false,
            json: false,
            includeE2e: true,
            fullE2e: false,
        })
    })

    test('--json only prints the plan', () => {
        expect(parseArguments(['--json', '--paths', 'a.ts, b.ts'])).toMatchObject({
            json: true,
            planOnly: true,
            paths: ['a.ts', 'b.ts'],
        })
    })

    test('an unknown flag is refused rather than ignored', () => {
        expect(() => parseArguments(['--fast'])).toThrow('Unknown argument --fast')
    })
})
