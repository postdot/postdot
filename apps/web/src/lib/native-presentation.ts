import type { ChannelListItem } from '@/lib/api'
import { providerMetaForExecution } from '@/providers/meta'
export function getNativePlatform(execution: ChannelListItem['execution'] | undefined) {
    return providerMetaForExecution(execution)?.id ?? 'custom'
}
export function getNativeEditorProfile(execution: ChannelListItem['execution'] | undefined) {
    return providerMetaForExecution(execution)?.editor ?? 'plain'
}
