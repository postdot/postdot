import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * How to run the renderer of designs, or null where there is none. The production image has it
 * built in a folder of its own, run by the image's Bun; from the sources it runs as it is.
 */
export function designRendererCommand(
    directory: string | undefined,
    sources: string = join(import.meta.dir, '../../../packages/design-renderer/src/process.ts'),
    bun: string | null = Bun.which('bun')
): readonly string[] | null {
    if (directory === 'off' || bun === null) return null
    const program = directory === undefined ? sources : join(directory, 'process.js')
    return existsSync(program) ? [bun, program] : null
}
