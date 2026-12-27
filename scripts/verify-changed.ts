/**
 * Narrow pre-push proof for agents: `bun run verify:changed`.
 *
 * Reads the diff against `origin/main` (committed, staged, unstaged and untracked paths),
 * plans the proof CI would run for exactly those paths, prints each choice with its reason,
 * then runs it. CI owns the build, footprint budget and container recovery. The full
 * browser matrix runs locally only when requested.
 *
 * Planning is a pure function of the changed paths so its classification is unit tested;
 * only `main` touches git, the file system, Docker and child processes.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
    collectChangedPaths,
    isDocumentationPath,
    listSpecFiles,
    matchesPattern,
    resolveAffectedScenarios,
} from './e2e-affected'
import { startPostgres } from './postgres-test-server'

export { startPostgres }

export interface Workspace {
    readonly name: string
    /** Repository-relative directory, such as `packages/db`. */
    readonly directory: string
    readonly scripts: readonly string[]
}

export interface Step {
    readonly title: string
    readonly command: readonly string[]
    readonly reasons: readonly string[]
    readonly cwd?: string
    /** Runs against a PostgreSQL server; one is started with Docker when none is configured. */
    readonly postgres?: boolean
    readonly env?: Readonly<Record<string, string>>
}

export interface Plan {
    readonly kind: 'empty' | 'documentation' | 'targeted' | 'broad'
    readonly summary: string
    readonly steps: readonly Step[]
    /** Proof this command leaves to CI, with the reason. */
    readonly deferred: readonly string[]
}

export interface PlanInput {
    readonly paths: readonly string[]
    readonly deleted?: readonly string[]
    readonly workspaces: readonly Workspace[]
    readonly specs: readonly string[]
    /** Repository-relative `*.test.ts` files under `scripts/`. */
    readonly scriptTests: readonly string[]
    readonly includeE2e?: boolean
    readonly fullE2e?: boolean
    /** Commit the working tree is compared with for whitespace errors (the merge base). */
    readonly diffBase?: string
}

/**
 * Prose and agent guidance: CI's own scope check treats these as non-product, and no unit
 * test or browser journey reads them.
 */
const GUIDANCE_PATTERNS = [
    '.agents/**',
    '.claude/**',
    '.agent/**',
    '.opencode/**',
    '.clinerules/**',
    'skills/**',
    'skills-lock.json',
    'cspell-words.txt',
] as const

/**
 * Files whose change can affect every workspace or the gates themselves. They get the same
 * static and unit proof as CI's static and unit jobs instead of a guessed subset.
 */
const BROAD_PATTERNS = [
    'package.json',
    'bun.lock',
    'bunfig.toml',
    'turbo.json',
    'tsconfig.json',
    'cspell.json',
    'oxfmt.config.ts',
    'oxlint.config.ts',
    'commitlint.config.mjs',
    '.husky/**',
    '.github/workflows/ci.yml',
] as const

/** Only these suites switch engine with `POSTDOT_TEST_ENGINE` in CI's PostgreSQL job. */
const POSTGRES_SUITES = ['packages/db', 'packages/auth', 'apps/api'] as const

/** Root scripts that a workspace runs as part of its own checks. */
const SCRIPT_OWNERS: readonly { readonly pattern: string; readonly directory: string }[] = [
    { pattern: 'scripts/i18n-*.ts', directory: 'apps/web' },
]

const ROOT_SOURCE_PATTERNS = ['scripts/**', 'e2e/**', 'playwright.config.ts'] as const

/**
 * Root tests that guard workspace files rather than a script of their own. A change to a
 * matching path runs them even when nothing under `scripts/` changed: a workspace config
 * that starts importing a root file must still pass the Turbo input guard.
 */
const REPOSITORY_GUARDS: readonly {
    readonly test: string
    readonly patterns: readonly string[]
}[] = [
    {
        test: 'scripts/turbo-global-inputs.test.ts',
        patterns: [
            'apps/**/*.ts',
            'apps/**/*.tsx',
            'packages/**/*.ts',
            'packages/**/*.tsx',
            'turbo.json',
            'apps/*/turbo.json',
            'packages/*/turbo.json',
        ],
    },
    {
        test: 'scripts/browser-sidecar.test.ts',
        patterns: ['containers/postdot-browser/**', 'compose.yaml'],
    },
    {
        test: 'scripts/web-import-time-globals.test.ts',
        patterns: ['apps/web/src/**/*.ts', 'apps/web/src/**/*.tsx'],
    },
    {
        test: 'scripts/route-registry.test.ts',
        patterns: [
            'apps/web/src/routes/dashboard.tsx',
            'apps/web/src/routes/dashboard/**',
            'e2e/experience/route-registry.ts',
        ],
    },
    {
        test: 'scripts/docs-ui-labels.test.ts',
        patterns: [
            'apps/docs/content/docs/(guides)/(getting-started)/first-publication.mdx',
            'apps/web/messages/en.json',
        ],
    },
    {
        test: 'scripts/i18n-copy-length.test.ts',
        patterns: [
            'apps/web/messages/*.json',
            'scripts/i18n-copy-length.ts',
            'scripts/i18n-copy-length-baseline.json',
        ],
    },
    {
        test: 'scripts/api-parity.test.ts',
        patterns: [
            'apps/api/src/**/*.ts',
            'packages/cli/src/**/*.ts',
            'scripts/api-parity.test.ts',
        ],
    },
]

function isGuidance(path: string) {
    return GUIDANCE_PATTERNS.some(pattern => matchesPattern(path, pattern))
}

function isProse(path: string) {
    return isDocumentationPath(path) || isGuidance(path)
}

function workspaceOf(path: string, workspaces: readonly Workspace[]) {
    return workspaces.find(workspace => path.startsWith(`${workspace.directory}/`))
}

function isPostgresTrigger(path: string) {
    return path.startsWith('packages/db/') || path.endsWith('.sql')
}

function scriptTestsFor(path: string, scriptTests: readonly string[]): string[] {
    if (!path.startsWith('scripts/')) return []
    if (scriptTests.includes(path)) return [path]
    const sibling = path.replace(/\.(ts|tsx|py|sh)$/, '.test.ts')
    if (scriptTests.includes(sibling)) return [sibling]
    const directory = path.slice(0, path.lastIndexOf('/'))
    if (directory === 'scripts') return []
    return scriptTests.filter(test => test.startsWith(`${directory}/`))
}

function addReason(map: Map<string, string[]>, key: string, reason: string) {
    const reasons = map.get(key) ?? []
    if (!reasons.includes(reason)) reasons.push(reason)
    map.set(key, reasons)
}

function filters(names: readonly string[], dependents: boolean) {
    return names.map(name => `--filter=${dependents ? '...' : ''}${name}`)
}

const EDITOR_LAB_SPEC = 'e2e/editor-experiment.spec.ts'
/** It needs the built extension, so its own command runs it, here as in CI. */
const EXTENSION_SPEC = 'e2e/extension.spec.ts'

/**
 * Browser scenarios the way CI's e2e jobs run them: against the production Studio build, one
 * worker, plus the editor lab spec in development mode. An empty `specs` means every scenario.
 */
function browserSteps(title: string, specs: readonly string[], reasons: readonly string[]): Step[] {
    const studio = specs.filter(spec => spec !== EXTENSION_SPEC)
    const steps: Step[] = []
    if (specs.length === 0 || specs.includes(EXTENSION_SPEC))
        steps.push({
            title: 'Browser extension scenario',
            command: ['bun', 'run', 'test:e2e:extension'],
            reasons: ['CI runs the built extension in a real Chromium'],
        })
    if (specs.length > 0 && studio.length === 0) return steps
    steps.push(
        {
            title: 'Production Studio build for the browser scenarios',
            command: ['bun', 'run', '--cwd', 'apps/web', 'build'],
            reasons: ['CI runs browser scenarios against the production build'],
        },
        {
            title,
            command: ['bunx', 'playwright', 'test', '--workers=1', ...studio],
            env: { POSTDOT_E2E_PRODUCTION_WEB: 'true' },
            reasons,
        }
    )
    if (specs.length === 0 || specs.includes(EDITOR_LAB_SPEC))
        steps.push({
            title: 'Editor lab scenario in development mode',
            command: ['bunx', 'playwright', 'test', '--workers=1', EDITOR_LAB_SPEC],
            reasons: ['CI runs the editor lab without the production build'],
        })
    return steps
}

function changedScenarios(specs: readonly string[]): Step[] {
    return browserSteps(`Changed browser scenarios (${specs.length})`, specs, [
        'each edited scenario must pass before CI runs the rest',
    ])
}

const LEFT_TO_CI = [
    'production build and anonymous JavaScript budget (build job)',
    'production image backup and restore (recovery job)',
] as const

export function planVerification(input: PlanInput): Plan {
    const paths = [...new Set(input.paths)].sort()
    const deleted = new Set(input.deleted ?? [])
    const present = paths.filter(path => !deleted.has(path))
    const includeE2e = input.includeE2e ?? true

    if (paths.length === 0) {
        return {
            kind: 'empty',
            summary: 'No change against the base: nothing to prove.',
            steps: [],
            deferred: [],
        }
    }

    const spelling: Step = {
        title: 'Spelling of the changed files',
        command: [
            'bunx',
            'cspell',
            'lint',
            '--no-progress',
            '--no-summary',
            '--show-context',
            '--no-must-find-files',
            ...present,
        ],
        reasons: ['every changed file passes the repository spelling gate'],
    }
    const whitespace: Step = {
        title: 'Whitespace errors in the diff',
        command: ['git', 'diff', '--check', input.diffBase ?? 'HEAD'],
        reasons: ['conflict markers and trailing whitespace fail review'],
    }

    if (paths.every(isProse)) {
        return {
            kind: 'documentation',
            summary: `Documentation only (${paths.length} file(s)): spelling and whitespace, no runtime test reads these files.`,
            steps: present.length > 0 ? [spelling, whitespace] : [whitespace],
            deferred: [],
        }
    }

    const broad = paths.filter(path =>
        BROAD_PATTERNS.some(pattern => matchesPattern(path, pattern))
    )
    const unknown = paths.filter(
        path =>
            !isProse(path) &&
            workspaceOf(path, input.workspaces) === undefined &&
            !ROOT_SOURCE_PATTERNS.some(pattern => matchesPattern(path, pattern)) &&
            !path.startsWith('integrations/') &&
            !path.startsWith('.github/') &&
            !BROAD_PATTERNS.some(pattern => matchesPattern(path, pattern))
    )
    // CI's scope check skips browser tests for the documentation site as for prose.
    const productPaths = paths.filter(path => !isProse(path) && !path.startsWith('apps/docs/'))
    const deferred: string[] = [...LEFT_TO_CI]
    const steps: Step[] = []

    if (paths.some(path => matchesPattern(path, 'apps/web/messages/*.json')))
        steps.push({
            title: 'Names and length of the changed messages',
            command: [
                'bun',
                'run',
                'scripts/i18n-copy-length.ts',
                '--compare-base',
                input.diffBase ?? 'HEAD',
            ],
            reasons: ['CI refuses a new key without a known role, which only the base reveals'],
        })

    if (broad.length > 0 || unknown.length > 0) {
        const reason =
            broad.length > 0
                ? `${broad.join(', ')} can change every workspace or the gates themselves`
                : `no rule maps ${unknown.join(', ')}, so the whole static and unit proof runs`
        steps.push(
            {
                title: 'Format, lint and types of the whole repository',
                command: ['bun', 'run', 'check:quick'],
                reasons: [reason],
            },
            {
                title: 'Every unit test',
                command: ['bun', 'run', 'test:unit'],
                reasons: [reason],
            }
        )
        const changedSpecs = present.filter(path => input.specs.includes(path))
        if (changedSpecs.length > 0 && includeE2e) steps.push(...changedScenarios(changedSpecs))
        if (present.length > 0) steps.push(spelling)
        steps.push(whitespace)
        deferred.push('PostgreSQL unit tests (postgres job)', 'browser matrix (e2e jobs)')
        return {
            kind: 'broad',
            summary: `Broad change: ${reason}.`,
            steps,
            deferred,
        }
    }

    const touched = new Map<string, string[]>()
    const workspaceByName = new Map(input.workspaces.map(workspace => [workspace.name, workspace]))
    for (const path of paths) {
        if (isProse(path)) continue
        const workspace = workspaceOf(path, input.workspaces)
        if (workspace !== undefined) addReason(touched, workspace.name, path)
        for (const owner of SCRIPT_OWNERS) {
            if (!matchesPattern(path, owner.pattern)) continue
            const ownerWorkspace = input.workspaces.find(item => item.directory === owner.directory)
            if (ownerWorkspace !== undefined) addReason(touched, ownerWorkspace.name, path)
        }
    }
    const touchedNames = [...touched.keys()].sort()
    const describe = (names: readonly string[]) =>
        names.map(name => `${name} (${touched.get(name)!.slice(0, 3).join(', ')})`)

    if (touchedNames.length > 0) {
        steps.push({
            title: 'Format and lint of the touched workspaces',
            command: ['bunx', 'turbo', 'run', 'format', 'lint', ...filters(touchedNames, false)],
            reasons: describe(touchedNames),
        })
        steps.push({
            title: 'Types and unit tests of the touched workspaces and their dependents',
            command: ['bunx', 'turbo', 'run', 'typecheck', 'test', ...filters(touchedNames, true)],
            reasons: [
                ...describe(touchedNames),
                'a dependent can break on a changed export, so it is checked too',
            ],
        })
        const touchesUi = touchedNames.some(name =>
            ['apps/web', 'packages/ui', 'apps/docs', 'apps/mobile'].includes(
                workspaceByName.get(name)!.directory
            )
        )
        if (touchesUi)
            steps.push(
                {
                    title: 'Icon buttons carry accessible names',
                    command: ['bun', 'run', 'scripts/check-icon-buttons.ts'],
                    reasons: ['Studio or UI components changed (part of check:quick)'],
                },
                {
                    title: 'Solar icons stay bare',
                    command: ['bun', 'run', 'scripts/check-solar-icon-shapes.ts'],
                    reasons: ['Studio or UI components changed (part of check:quick)'],
                }
            )
    }

    const rootSources = present.filter(
        path =>
            ROOT_SOURCE_PATTERNS.some(pattern => matchesPattern(path, pattern)) &&
            /\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(path)
    )
    if (rootSources.length > 0) {
        steps.push(
            {
                title: 'Format of the changed root sources',
                command: ['bun', 'fmt', '--check', ...rootSources],
                reasons: rootSources,
            },
            {
                title: 'Lint of the changed root sources',
                command: ['bun', 'lint', '--no-script', '--deny-warnings', ...rootSources],
                reasons: rootSources,
            },
            {
                title: 'Types of the root scripts and browser tests',
                command: ['bunx', 'tsc', '--noEmit'],
                reasons: ['the root project compiles scripts/ and e2e/ together'],
            }
        )
    }

    const guards = REPOSITORY_GUARDS.filter(
        guard =>
            input.scriptTests.includes(guard.test) &&
            paths.some(path => guard.patterns.some(pattern => matchesPattern(path, pattern)))
    ).map(guard => guard.test)
    const scriptTests = [
        ...new Set([...paths.flatMap(path => scriptTestsFor(path, input.scriptTests)), ...guards]),
    ].filter(path => !deleted.has(path))
    if (scriptTests.length > 0)
        steps.push({
            title: 'Tests of the changed scripts',
            command: ['bun', 'test', ...scriptTests.map(path => `./${path}`)],
            reasons: scriptTests,
        })

    const postgresTriggers = paths.filter(isPostgresTrigger)
    if (postgresTriggers.length > 0) {
        for (const directory of POSTGRES_SUITES) {
            if (!input.workspaces.some(workspace => workspace.directory === directory)) continue
            steps.push({
                title: `Unit tests of ${directory} on PostgreSQL`,
                command: ['bun', 'test'],
                cwd: directory,
                postgres: true,
                reasons: [
                    `${postgresTriggers.slice(0, 3).join(', ')} changed persistence or SQL`,
                    'SQLite and PostgreSQL must keep the same behavior',
                ],
            })
        }
    } else {
        deferred.push('PostgreSQL unit tests (postgres job): no persistence or SQL change')
    }

    const integrations = paths.filter(path => path.startsWith('integrations/'))
    if (integrations.length > 0)
        steps.push(
            {
                title: 'Types of the integrations',
                command: ['npm', '--prefix', 'integrations', 'run', 'typecheck'],
                reasons: [...integrations.slice(0, 3), 'mirrors the n8n workflow'],
            },
            {
                title: 'Lint of the integrations',
                command: ['npm', '--prefix', 'integrations', 'run', 'lint'],
                reasons: [...integrations.slice(0, 3), 'mirrors the n8n workflow'],
            }
        )

    const e2eResolution =
        productPaths.length === 0
            ? undefined
            : resolveAffectedScenarios(productPaths, input.specs, [...deleted])
    if (e2eResolution === undefined || e2eResolution.mode === 'documentation') {
        // No browser journey observes the documentation site or prose.
    } else if (e2eResolution.mode === 'targeted') {
        const specs = e2eResolution.scenarios.map(scenario => scenario.spec)
        if (includeE2e)
            steps.push(
                ...browserSteps(
                    `Affected browser scenarios (${specs.length})`,
                    specs,
                    e2eResolution.scenarios.map(
                        scenario => `${scenario.spec}: ${scenario.reasons.join('; ')}`
                    )
                )
            )
        else deferred.push(`affected browser scenarios (${specs.join(', ')}): --no-e2e`)
        deferred.push('the other browser scenarios (e2e jobs)')
    } else if (input.fullE2e && includeE2e) {
        steps.push(
            ...browserSteps(
                'Full browser matrix',
                [],
                [e2eResolution.reason, 'requested with --e2e-full']
            )
        )
    } else {
        // The matrix is CI's job; the scenarios edited in this change are still proven here.
        const changedSpecs = present.filter(path => input.specs.includes(path))
        if (changedSpecs.length > 0 && includeE2e) steps.push(...changedScenarios(changedSpecs))
        deferred.push(
            `full browser matrix (e2e jobs): ${e2eResolution.reason}; run it here only with --e2e-full`
        )
    }

    if (present.length > 0) steps.push(spelling)
    steps.push(whitespace)

    return {
        kind: 'targeted',
        summary:
            touchedNames.length > 0
                ? `Targeted: ${touchedNames.length} workspace(s) touched (${touchedNames.join(', ')}).`
                : 'Targeted: root scripts, browser tests or integrations only.',
        steps,
        deferred,
    }
}

export function formatPlan(plan: Plan, base: string): string {
    const lines = [`verify:changed against ${base}`, plan.summary]
    plan.steps.forEach((step, index) => {
        lines.push(`${index + 1}. ${step.title}`)
        const env = Object.entries(step.env ?? {}).map(([key, value]) => `${key}=${value} `)
        lines.push(
            `   $ ${step.cwd ? `(cd ${step.cwd}) ` : ''}${env.join('')}${step.command.join(' ')}`
        )
        const shown = step.reasons.length > 6 ? step.reasons.slice(0, 5) : step.reasons
        for (const reason of shown) lines.push(`   because ${reason}`)
        if (shown.length < step.reasons.length)
            lines.push(`   and ${step.reasons.length - shown.length} more changed file(s)`)
    })
    if (plan.deferred.length > 0) {
        lines.push('Left to CI (subject to workflow scope):')
        for (const item of plan.deferred) lines.push(`  - ${item}`)
    }
    return lines.join('\n')
}

export function discoverWorkspaces(root: string): Workspace[] {
    const workspaces: Workspace[] = []
    for (const parent of ['apps', 'packages', 'services']) {
        const directory = join(root, parent)
        if (!existsSync(directory)) continue
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const manifest = join(directory, entry.name, 'package.json')
            if (!entry.isDirectory() || !existsSync(manifest)) continue
            const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
                name: string
                scripts?: Record<string, string>
            }
            workspaces.push({
                name: parsed.name,
                directory: `${parent}/${entry.name}`,
                scripts: Object.keys(parsed.scripts ?? {}),
            })
        }
    }
    return workspaces.sort((left, right) => left.directory.localeCompare(right.directory))
}

function listScriptTests(root: string): string[] {
    const found: string[] = []
    const walk = (relative: string) => {
        for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
            const path = `${relative}/${entry.name}`
            if (entry.isDirectory() && entry.name !== '__pycache__' && entry.name !== 'fixtures')
                walk(path)
            else if (entry.isFile() && entry.name.endsWith('.test.ts')) found.push(path)
        }
    }
    walk('scripts')
    return found.sort()
}

interface Arguments {
    readonly base: string
    readonly paths: readonly string[] | undefined
    readonly planOnly: boolean
    readonly json: boolean
    readonly includeE2e: boolean
    readonly fullE2e: boolean
}

export function parseArguments(argv: readonly string[]): Arguments {
    let base = 'origin/main'
    let paths: string[] | undefined
    let planOnly = false
    let json = false
    let includeE2e = true
    let fullE2e = false
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]!
        if (argument === '--base') base = argv[++index] ?? base
        else if (argument === '--paths')
            paths = (argv[++index] ?? '')
                .split(',')
                .map(path => path.trim())
                .filter(Boolean)
        else if (argument === '--plan') planOnly = true
        else if (argument === '--json') {
            json = true
            planOnly = true
        } else if (argument === '--no-e2e') includeE2e = false
        else if (argument === '--e2e-full') fullE2e = true
        else throw new Error(`Unknown argument ${argument}`)
    }
    return { base, paths, planOnly, json, includeE2e, fullE2e }
}

function run(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
    const result = spawnSync(command[0]!, command.slice(1), { cwd, env, stdio: 'inherit' })
    if (result.error !== undefined) throw result.error
    return result.status ?? 1
}

function capture(command: readonly string[]) {
    const result = spawnSync(command[0]!, command.slice(1), { encoding: 'utf8' })
    return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function main() {
    const root = resolve(import.meta.dir, '..')
    const options = parseArguments(Bun.argv.slice(2))
    const collected =
        options.paths === undefined
            ? collectChangedPaths(options.base)
            : { paths: options.paths, deleted: [] }
    const mergeBase = capture(['git', 'merge-base', options.base, 'HEAD']).stdout.trim()
    const plan = planVerification({
        diffBase: mergeBase || options.base,
        paths: collected.paths,
        deleted: collected.deleted,
        workspaces: discoverWorkspaces(root),
        specs: listSpecFiles(join(root, 'e2e')),
        scriptTests: listScriptTests(root),
        includeE2e: options.includeE2e,
        fullE2e: options.fullE2e,
    })
    if (options.json) {
        console.log(JSON.stringify({ base: options.base, ...plan }, null, 2))
        return
    }
    console.log(formatPlan(plan, options.base))
    if (options.planOnly || plan.steps.length === 0) return

    let postgres: { url: string; stop: () => void } | undefined
    const stopPostgres = () => postgres?.stop()
    process.on('SIGINT', () => {
        stopPostgres()
        process.exit(130)
    })
    try {
        for (const [index, step] of plan.steps.entries()) {
            const env: NodeJS.ProcessEnv = { ...process.env, ...step.env }
            if (step.postgres) {
                const configured = process.env.POSTDOT_TEST_POSTGRES_URL
                if (configured === undefined) postgres ??= startPostgres()
                env.POSTDOT_TEST_ENGINE = 'postgres'
                env.POSTDOT_TEST_POSTGRES_URL = configured ?? postgres!.url
            }
            console.log(`\n[${index + 1}/${plan.steps.length}] ${step.title}`)
            const startedAt = performance.now()
            const status = run(step.command, join(root, step.cwd ?? '.'), env)
            const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
            if (status !== 0) {
                console.error(`\nverify:changed failed at "${step.title}" after ${seconds}s.`)
                process.exitCode = status
                return
            }
            console.log(`[${index + 1}/${plan.steps.length}] passed in ${seconds}s`)
        }
        console.log('\nverify:changed passed. CI selects additional checks for this change.')
    } finally {
        stopPostgres()
    }
}

if (import.meta.main) main()
