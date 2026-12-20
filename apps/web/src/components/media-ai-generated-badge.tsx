import { Badge } from '@postdot/ui/components/badge'
import { BotIcon } from '@solar-icons/react/linear/bot'

import * as m from '@/paraglide/messages.js'

/**
 * Whether a media asset was produced by AI generation rather than uploaded.
 * Reads the serialized kind first, then the provenance record PR #616 stored
 * on the asset, so payloads from either shape are recognised.
 */
export function isAiGeneratedMediaAsset(asset: {
    readonly generationKind?: string | null
    readonly generation?: { readonly origin?: string } | null
}): boolean {
    return asset.generationKind === 'ai' || asset.generation?.origin === 'ai-generated'
}

/** The quiet "AI generated" mark shown wherever a generated asset appears. */
export function MediaAiGeneratedBadge({ className }: { readonly className?: string }) {
    return (
        <Badge variant="outline" className={className}>
            <BotIcon aria-hidden="true" className="size-3.5" />
            {m.media_ai_generated_label()}
        </Badge>
    )
}
