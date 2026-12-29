import type { ChannelProfileDefinition } from './channel-profile'
import { DomainInvariantError } from './invariants'

interface MediaSchema {
    readonly type: string
    readonly maxItems?: number
}

/**
 * The next version of a native profile whose network takes more media, and optionally asks
 * for more about them. The version it starts from is left alone: a channel keeps the limits
 * it was made with until somebody updates its rules.
 *
 * Continuation messages of a thread carry the same limit as the first one.
 */
export function withMediaRules(
    profile: ChannelProfileDefinition,
    rules: {
        /** Names this step in the hashes and the capabilities, like `thread` or `quote`. */
        readonly name: string
        /** The execution revision whose worker knows these limits. */
        readonly revision: string
        readonly maxItems: number
        readonly properties?: Readonly<Record<string, unknown>>
    }
): ChannelProfileDefinition {
    const binding = profile.fieldBindings.find(field => field.semantic === 'ordered_media')
    const property = binding?.path.slice(1)
    const schema = profile.contentSchema as Record<string, unknown> & {
        readonly properties: Readonly<Record<string, unknown>>
    }
    if (
        profile.execution.kind !== 'built_in' ||
        property === undefined ||
        schema.properties[property] === undefined
    )
        throw new DomainInvariantError(
            'invalid_content',
            'Media rules require a native contract with a media field'
        )
    const media = {
        ...(schema.properties[property] as MediaSchema),
        maxItems: rules.maxItems,
    }
    const thread = schema.properties.thread as
        | {
              readonly items: {
                  readonly properties: Readonly<Record<string, unknown>>
              }
          }
        | undefined
    return {
        ...profile,
        version: profile.version + 1,
        profileHash: `${profile.profileHash}-${rules.name}`,
        schemaHash: `${profile.schemaHash}-${rules.name}`,
        contentSchema: {
            ...schema,
            properties: {
                ...schema.properties,
                [property]: media,
                ...(thread?.items.properties.media === undefined
                    ? {}
                    : {
                          thread: {
                              ...thread,
                              items: {
                                  ...thread.items,
                                  properties: { ...thread.items.properties, media },
                              },
                          },
                      }),
                ...rules.properties,
            },
        },
        capabilities: {
            ...profile.capabilities,
            revision: `${profile.capabilities.revision}-${rules.name}`,
            mediaFields: profile.capabilities.mediaFields.map(field =>
                field.bindingId === binding!.id ? { ...field, maxItems: rules.maxItems } : field
            ),
        },
        execution: { ...profile.execution, revision: rules.revision },
    }
}

/** How many media one message may carry under these rules, or null when they do not say. */
export function mediaLimitOf(profile: unknown): number | null {
    const fields = (
        profile as { capabilities?: { mediaFields?: readonly { maxItems?: unknown }[] } } | null
    )?.capabilities?.mediaFields
    const limit = fields?.[0]?.maxItems
    return typeof limit === 'number' ? limit : null
}
