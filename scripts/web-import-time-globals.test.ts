import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { parseSync, visitorKeys } from 'oxc-parser'

/**
 * The web suite runs in Bun with no DOM, so a module that reads `window`, `document`
 * or `localStorage` while it is imported fails whatever test file happens to load it
 * first, and passes when another file installed a fake before it (issue #239). Browser
 * globals belong inside the function that needs them, never at module scope.
 */
const root = resolve(import.meta.dir, '..')
const webRoot = resolve(root, 'apps/web')
const browserGlobals = new Set(['window', 'document', 'localStorage'])
// Function bodies run when something calls them. `typeof window` never throws and is
// the portable way to detect a browser, so it is not a read.
const deferredTypes = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
])
// `index.html` loads the entry in the browser and nothing imports it.
const browserEntries = new Set(['src/main.tsx'])

interface Node {
    readonly type: string
    readonly start: number
    readonly end: number
    readonly [key: string]: unknown
}

function isNode(value: unknown): value is Node {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { type?: unknown }).type === 'string'
    )
}

/** A name that labels a property instead of reading a value, such as `{ document: 1 }`. */
function isPropertyName(node: Node, parent: Node | undefined) {
    if (parent === undefined) return false
    if (parent.type === 'MemberExpression') return parent.property === node && !parent.computed
    if (parent.type === 'Property') return parent.key === node && !parent.computed
    return (
        parent.key === node &&
        (parent.type === 'TSPropertySignature' ||
            parent.type === 'MethodDefinition' ||
            parent.type === 'PropertyDefinition')
    )
}

function isTypeofOperand(node: Node, parent: Node | undefined) {
    return (
        parent !== undefined &&
        parent.type === 'UnaryExpression' &&
        parent.operator === 'typeof' &&
        parent.argument === node
    )
}

function findImportTimeReads(file: string, source: string): string[] {
    const { program, errors } = parseSync(file, source)
    if (errors.length > 0) return errors.map(error => `${file}: ${error.message}`)
    const lines = source.split('\n')
    const reads: string[] = []
    const scan = (node: Node, parent: Node | undefined, deferred: boolean) => {
        const nested = deferred || deferredTypes.has(node.type)
        if (
            !nested &&
            node.type === 'Identifier' &&
            browserGlobals.has(String(node.name)) &&
            !isPropertyName(node, parent) &&
            !isTypeofOperand(node, parent)
        ) {
            const line = source.slice(0, node.start).split('\n').length
            reads.push(`${file}:${line}: ${lines[line - 1]?.trim() ?? ''}`)
        }
        for (const key of visitorKeys[node.type] ?? []) {
            const value: unknown = node[key]
            for (const child of Array.isArray(value) ? value : [value]) {
                if (isNode(child)) scan(child, node, nested)
            }
        }
    }
    scan(program as unknown as Node, undefined, false)
    return reads
}

test('web modules never read a browser global while they are imported', async () => {
    const reads: string[] = []
    const files = new Bun.Glob('src/**/*.{ts,tsx}').scan({ cwd: webRoot })
    for await (const file of files) {
        if (/\.(?:test|stories|typecheck)\.tsx?$/.test(file)) continue
        if (file.startsWith('src/paraglide/') || file === 'src/routeTree.gen.ts') continue
        if (browserEntries.has(file)) continue
        reads.push(...findImportTimeReads(file, readFileSync(resolve(webRoot, file), 'utf8')))
    }
    expect(reads.sort()).toEqual([])
})
