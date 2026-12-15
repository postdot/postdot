import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const COMMAND_ARITY: Record<string, number> = {
    M: 2,
    m: 2,
    L: 2,
    l: 2,
    H: 1,
    h: 1,
    V: 1,
    v: 1,
    C: 6,
    c: 6,
    S: 4,
    s: 4,
    Q: 4,
    q: 4,
    T: 2,
    t: 2,
    A: 7,
    a: 7,
    Z: 0,
    z: 0,
}

/**
 * Validate SVG path command arity so Android's strict `react-native-svg`
 * `PathParser` cannot crash at runtime on a truncated Bezier or arc segment.
 */
function validateSvgPathArity(d: string): string | null {
    const tokens =
        d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []
    let index = 0
    let command = ''
    while (index < tokens.length) {
        const token = tokens[index]!
        if (/^[A-Za-z]$/.test(token)) {
            command = token
            index += 1
            if (command === 'Z' || command === 'z') continue
        }
        const arity = COMMAND_ARITY[command]
        if (arity === undefined || arity === 0) {
            return `Unexpected SVG command "${command}" at token ${index}`
        }
        for (let arg = 0; arg < arity; arg += 1) {
            const current = tokens[index]
            if (current === undefined || /^[A-Za-z]$/.test(current)) {
                return `Command "${command}" expected ${arity} args but ended early at token ${index} ("${current ?? 'EOF'}")`
            }
            index += 1
        }
    }
    return null
}

describe('Icon.tsx SVG paths', () => {
    test('every icon path has valid SVG command arity for Android PathParser', () => {
        const source = readFileSync(join(import.meta.dir, 'Icon.tsx'), 'utf8')
        const paths = [...source.matchAll(/'(M[^']+)'/g)].map(match => match[1]!)
        expect(paths.length).toBeGreaterThan(15)
        for (const pathData of paths) {
            expect(validateSvgPathArity(pathData)).toBeNull()
        }
    })
})
