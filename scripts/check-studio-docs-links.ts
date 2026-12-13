import { readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { docsPathFromContentFile, registeredDocsPaths } from '../apps/web/src/lib/docs-links.ts'

const rootDirectory = resolve(import.meta.dir, '..')
const contentDirectory = join(rootDirectory, 'apps/docs/content/docs')

/** Registered Studio docs paths that no content file serves. */
export function findMissingDocsPaths(
    availablePaths: ReadonlySet<string>,
    registeredPaths: readonly string[] = registeredDocsPaths()
): string[] {
    return registeredPaths.filter(path => !availablePaths.has(path))
}

/** Public URL paths served by the base-locale pages under `directory`. */
export function collectAvailableDocsPaths(directory: string = contentDirectory): Set<string> {
    const available = new Set<string>()
    const files = readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name))
    for (const file of files) {
        const docsPath = docsPathFromContentFile(relative(directory, file).replaceAll('\\', '/'))
        if (docsPath !== null) available.add(docsPath)
    }
    return available
}

if (import.meta.main) {
    const missing = findMissingDocsPaths(collectAvailableDocsPaths())
    if (missing.length > 0) {
        console.error(
            `Studio docs links point at pages that do not exist under apps/docs/content/docs:\n${missing
                .map(path => `  ${path}`)
                .join(
                    '\n'
                )}\nRegister the proof in apps/web/src/lib/docs-links.ts only with its page.`
        )
        process.exit(1)
    }
    console.log(
        `All ${registeredDocsPaths().length} registered Studio docs paths resolve to a docs page.`
    )
}
