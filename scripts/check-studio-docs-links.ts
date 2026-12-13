import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import {
    docsPathFromContentFile,
    providerDocsPath,
    registeredDocsPaths,
} from '../apps/web/src/lib/docs-links.ts'

const rootDirectory = resolve(import.meta.dir, '..')
const contentDirectory = join(rootDirectory, 'apps/docs/content/docs')
const webProvidersDirectory = join(rootDirectory, 'apps/web/src/providers')

const SETUP_GUIDE_LINK_PATTERN = /<SetupGuideLink\b[^>]*\bprovider=["']([a-z0-9-]+)["']/g

/** Provider guide paths actually referenced by `<SetupGuideLink provider="..." />` in Studio. */
export function collectReferencedProviderDocsPaths(
    directory: string = webProvidersDirectory
): string[] {
    const paths = new Set<string>()
    const files = readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
        .map(entry => join(entry.parentPath, entry.name))
    for (const file of files) {
        const source = readFileSync(file, 'utf8')
        for (const match of source.matchAll(SETUP_GUIDE_LINK_PATTERN)) {
            const slug = match[1]
            if (slug) paths.add(providerDocsPath(slug))
        }
    }
    return [...paths].sort()
}

/** Every Studio docs path that must resolve to a page under apps/docs/content/docs. */
export function collectStudioDocsPaths(): string[] {
    return [...new Set([...registeredDocsPaths(), ...collectReferencedProviderDocsPaths()])]
}

/** Registered or referenced Studio docs paths that no content file serves. */
export function findMissingDocsPaths(
    availablePaths: ReadonlySet<string>,
    studioPaths: readonly string[] = collectStudioDocsPaths()
): string[] {
    return studioPaths.filter(path => !availablePaths.has(path))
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
    const studioPaths = collectStudioDocsPaths()
    const missing = findMissingDocsPaths(collectAvailableDocsPaths(), studioPaths)
    if (missing.length > 0) {
        console.error(
            `Studio docs links point at pages that do not exist under apps/docs/content/docs:\n${missing
                .map(path => `  ${path}`)
                .join('\n')}\nOnly link a docs path in Studio when its page exists.`
        )
        process.exit(1)
    }
    console.log(`All ${studioPaths.length} Studio docs paths resolve to a docs page.`)
}
