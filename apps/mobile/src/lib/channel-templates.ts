import type { PostdotClient } from '@postdot/client'
import {
    builtInChannelProfileTemplatePrefix,
    channelProfileTemplates,
    manualBuilderStarter,
    templatesFromPresets,
    type ChannelProfileTemplate,
    type EditableChannelProfile,
    type ShippedChannelProfile,
} from '@postdot/core/channel-rules'

import type { Rules } from './channel-rules'
import { read, routesOf, type Call } from './routes'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

interface PresetRoutes {
    readonly 'channel-profile-presets': {
        readonly get: Call<{ readonly presets: readonly ShippedChannelProfile[] }>
    }
}

/** What the rules of a new channel start from. */
export interface Starters {
    readonly templates: readonly ChannelProfileTemplate[]
    /** For a channel published by hand; missing on a server that does not ship it. */
    readonly manual: EditableChannelProfile | undefined
}

export function startersFrom(presets: readonly ShippedChannelProfile[]): Starters {
    return {
        templates: [...channelProfileTemplates, ...templatesFromPresets(presets)],
        manual: manualBuilderStarter(presets),
    }
}

export async function readStarters(client: PostdotClient): Promise<Starters> {
    return startersFrom(
        read(await routesOf<PresetRoutes>(client)['channel-profile-presets'].get()).presets
    )
}

/** The rules a new channel is created with: the server works their fingerprints out. */
export function creationRules({
    profileHash: _profileHash,
    schemaHash: _schemaHash,
    ...authored
}: EditableChannelProfile): Rules {
    return authored
}

/** The platform a template copies; null for one of Postdot's own. */
export const templatePlatform = (id: string): string | null =>
    id.startsWith(builtInChannelProfileTemplatePrefix)
        ? id.slice(builtInChannelProfileTemplatePrefix.length)
        : null

const words: Readonly<Record<string, readonly [StudioMessageKey, StudioMessageKey]>> = {
    'custom-manual': [
        studioKey('channel_template_custom_manual_label'),
        studioKey('channel_template_custom_manual_description'),
    ],
    'custom-webhook': [
        studioKey('channel_template_custom_webhook_label'),
        studioKey('channel_template_custom_webhook_description'),
    ],
}

export function templateLabel(
    id: string,
    say: Say,
    platformName: (id: string) => string | null
): string {
    const own = words[id]
    if (own !== undefined) return say(own[0])
    const platform = templatePlatform(id)
    return (platform === null ? null : platformName(platform)) ?? platform ?? id
}

export function templateDetail(id: string, say: Say): string {
    const own = words[id]
    if (own !== undefined) return say(own[1])
    return templatePlatform(id) === null
        ? say('channel_custom_profile_fallback')
        : say('channel_custom_profile_starter_description')
}
