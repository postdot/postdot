import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { collectFonts, type FontManifest } from './fonts'
import type { Answer, Job } from './protocol'
import { measure, prepare, render } from './render'

/** Built, the renderer has its fonts beside it. From the sources, it reads Studio's. */
const beside = join(import.meta.dir, 'fonts/fonts.json')
if (existsSync(beside))
    prepare(
        JSON.parse(readFileSync(beside, 'utf8')) as FontManifest,
        join(import.meta.dir, 'fonts')
    )
else prepare(collectFonts(resolve(import.meta.dir, '../../..')))

const answer = (message: Answer) => process.send?.(message)

async function work(job: Job) {
    try {
        const result = job.kind === 'render' ? await render(job.request) : measure(job.request)
        answer({ id: job.id, ok: true, result })
    } catch (error) {
        const message = error instanceof Error ? error.message : 'The design could not be drawn'
        answer({ id: job.id, ok: false, message })
    }
}

process.on('message', job => void work(job as Job))
// Nothing is left to draw for once the server is gone.
process.on('disconnect', () => process.exit(0))
