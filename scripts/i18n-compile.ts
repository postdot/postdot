/**
 * Compiles the Paraglide catalog once per run.
 *
 * Turbo owns the compile as a task that `build`, `test`, `typecheck` and `dev` depend on, so
 * the generated files are written once, before any consumer reads them. The bun `pre*` hooks
 * run this script too, so a direct `bun run --cwd apps/web test` still works: when the
 * generated catalog is already newer than every input, it returns without compiling again.
 */

import { readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { splitLocales } from './i18n-split-locales'

const rootDirectory = resolve(import.meta.dir, '..')
const webDirectory = join(rootDirectory, 'apps/web')
const paraglideDirectory = join(webDirectory, 'src/paraglide')
const localesDirectory = join(webDirectory, 'src/locales')
const nonBaseLocales = ['fr', 'es', 'de', 'it'] as const

const inputPaths = [
    join(webDirectory, 'project.inlang/settings.json'),
    join(rootDirectory, 'scripts/i18n-compile.ts'),
    join(rootDirectory, 'scripts/i18n-split-locales.ts'),
    ...readdirSync(join(webDirectory, 'messages')).map(name =>
        join(webDirectory, 'messages', name)
    ),
]

/** Files that only exist once the catalog and every locale chunk have been written. */
const outputPaths = [
    join(paraglideDirectory, 'runtime.js'),
    join(paraglideDirectory, 'messages.d.ts'),
    ...nonBaseLocales.map(locale => join(localesDirectory, `${locale}.js`)),
]

function modifiedAt(path: string): number | undefined {
    try {
        return statSync(path).mtimeMs
    } catch {
        return undefined
    }
}

/** A catalog older than any input would hide a message edit, so only a newer one is reused. */
function isCurrent(): boolean {
    let newestInput = 0
    for (const path of inputPaths) {
        const mtime = modifiedAt(path)
        if (mtime === undefined) return false
        newestInput = Math.max(newestInput, mtime)
    }
    return outputPaths.every(path => {
        const mtime = modifiedAt(path)
        return mtime !== undefined && mtime >= newestInput
    })
}

function runParaglide(): void {
    const result = Bun.spawnSync(
        [
            'bunx',
            'paraglide-js',
            'compile',
            '--project',
            './project.inlang',
            '--outdir',
            './src/paraglide',
            '--strategy',
            'localStorage',
            'preferredLanguage',
            'baseLocale',
            '--emit-ts-declarations',
            '--output-structure',
            'message-modules',
        ],
        { cwd: webDirectory, stdout: 'inherit', stderr: 'inherit' }
    )
    if (result.exitCode !== 0) {
        throw new Error(`Paraglide compile failed with exit code ${result.exitCode}`)
    }
}

if (isCurrent()) {
    console.log('[i18n] Generated catalog is current; skipping the compile')
} else {
    runParaglide()
    await splitLocales()
}
