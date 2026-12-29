import { Badge } from '@postdot/ui/components/badge'
import { BotIcon } from '@solar-icons/react/linear/bot'

import * as m from '@/paraglide/messages.js'

/** Whether a media asset was produced by AI generation rather than uploaded. */
export { isAiGeneratedMedia as isAiGeneratedMediaAsset } from '@postdot/core'

/** The quiet "AI generated" mark shown wherever a generated asset appears. */
export function MediaAiGeneratedBadge({ className }: { readonly className?: string }) {
    return (
        <Badge variant="outline" className={className}>
            <BotIcon aria-hidden="true" className="size-3.5" />
            {m.media_ai_generated_label()}
        </Badge>
    )
}
