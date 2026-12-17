import type { ChannelListItem } from '@/lib/api'

/**
 * The one provider capability the composer's submit path needs, read without making the
 * provider registry a dependency of the project layout.
 *
 * The registry carries every connection form, preview and analytics reader (320 KiB raw,
 * 79 KiB Brotli, bundled with the emoji data). Importing it statically from the composer
 * context made it load on every project route, because that context is mounted by
 * `projects/$projectId` rather than by the composer. The composer submits rarely, so the
 * lookup waits for a submission and caches the loaded module afterwards.
 */
export async function preservesEmptyHeadline(
    execution: ChannelListItem['execution'] | undefined
): Promise<boolean> {
    const { providerRegistry } = await import('./registry')
    return providerRegistry.forExecution(execution)?.authoring?.preserveEmptyHeadline === true
}
