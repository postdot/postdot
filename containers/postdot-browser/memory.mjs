import { readFile } from 'node:fs/promises'

/** From here on, idle pages are put away early and nobody new is let in. */
export const tightMemoryRatio = 0.8

/**
 * Share of the container's memory limit in use, from 0 to 1. File pages the
 * kernel can drop at any time are left out, so a full cache does not read as
 * a full container. Returns null when there is no limit to compare with (no
 * cgroup v2, or no limit set): the slot count is then the only guard.
 */
export async function readMemoryRatio(root = '/sys/fs/cgroup') {
    try {
        const [limitText, usedText, detail] = await Promise.all(
            ['memory.max', 'memory.current', 'memory.stat'].map(name =>
                readFile(`${root}/${name}`, 'utf8')
            )
        )
        const limit = Number(limitText)
        const used = Number(usedText)
        if (!(limit > 0) || !Number.isFinite(limit) || !Number.isFinite(used)) return null
        const droppable = Number(/^inactive_file (\d+)$/m.exec(detail)?.[1] ?? 0)
        return Math.max(0, used - droppable) / limit
    } catch {
        return null
    }
}
