import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { experienceRoutes } from '../e2e/experience/route-registry'

const rootDirectory = join(import.meta.dir, '..')
const routesDirectory = join(rootDirectory, 'apps/web/src/routes')

// SPEC-010 acceptance 2 and NAV-07: the registry must declare every
// authenticated destination, so a new Studio route cannot ship undeclared.
// Layout routes (they render an Outlet) and redirect-only routes (they
// declare no component) are not destinations and need no entry.
function routeFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) return routeFiles(path)
        return entry.name.endsWith('.tsx') ? [path] : []
    })
}

function normalizePath(path: string): string {
    const withoutQuery = path.split('?')[0]!
    return withoutQuery.length > 1 ? withoutQuery.replace(/\/$/, '') : withoutQuery
}

const routePaths = new Set<string>()
const destinationPaths = new Set<string>()
for (const file of [
    join(routesDirectory, 'dashboard.tsx'),
    ...routeFiles(join(routesDirectory, 'dashboard')),
]) {
    const source = readFileSync(file, 'utf8')
    const declared = /createFileRoute\(\s*'([^']+)'/.exec(source)?.[1]
    if (declared === undefined) continue
    const path = normalizePath(declared)
    routePaths.add(path)
    const isLayout = source.includes('<Outlet')
    const isRedirect = !/\bcomponent\s*:/.test(source)
    if (!isLayout && !isRedirect) destinationPaths.add(path)
}

const context = {
    projectId: '$projectId',
    workspaceId: '$workspaceId',
    postId: '$postId',
    publicationId: '$publicationId',
    dotId: '$dotId',
} as const
const registryPaths = experienceRoutes.map(route => {
    const path = route.path(context)
    expect(path, `registry route ${route.id} must resolve with a full context`).not.toBeNull()
    return normalizePath(path!)
})

test('every Studio destination has a route registry entry', () => {
    const missing = [...destinationPaths].filter(path => !registryPaths.includes(path)).sort()
    expect(missing).toEqual([])
})

test('every registry entry names a real Studio route', () => {
    const stale = registryPaths.filter(path => !routePaths.has(path)).sort()
    expect(stale).toEqual([])
})

test('registry ids are unique', () => {
    const ids = experienceRoutes.map(route => route.id)
    expect(new Set(ids).size).toBe(ids.length)
})
