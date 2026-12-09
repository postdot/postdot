import { expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const rootDirectory = join(import.meta.dir, '..')
const guidePath = join(
    rootDirectory,
    'apps/docs/content/docs/(guides)/(getting-started)/first-publication.mdx'
)

// Bold spans in the guide name Studio controls; templated forms stand for a family of
// platform-specific labels, so they resolve by shape rather than by catalog value.
const templatedLabels = new Set(['Delete on [platform]'])

function catalogValues(catalog: Record<string, unknown>): Set<string> {
    const values = new Set<string>()
    const collect = (value: unknown) => {
        if (typeof value === 'string') values.add(value)
        else if (Array.isArray(value)) value.forEach(collect)
        else if (value !== null && typeof value === 'object') Object.values(value).forEach(collect)
    }
    Object.values(catalog).forEach(collect)
    return values
}

test('first-publication guide labels resolve to Studio catalog copy', async () => {
    const catalog = (await Bun.file(
        join(rootDirectory, 'apps/web/messages/en.json')
    ).json()) as Record<string, unknown>
    const values = catalogValues(catalog)
    const guide = await readFile(guidePath, 'utf8')
    const labels = [...new Set([...guide.matchAll(/\*\*([^*]+)\*\*/g)].map(match => match[1]!))]

    expect(labels.length).toBeGreaterThan(0)
    for (const label of labels) {
        if (templatedLabels.has(label)) continue
        expect(values.has(label), `guide label ${JSON.stringify(label)}`).toBe(true)
    }
})
