import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'

import { projectZoneName, projectZoneSuffix } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'

/** Names the zone of the times on a page once, and only when it is not the reader's own. */
export function ProjectZone({ timeZone }: { readonly timeZone: string }) {
    const { locale } = useLanguage()
    if (projectZoneSuffix(timeZone) === '') return null
    return (
        <span
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
            data-project-zone="true">
            <ClockCircleIcon aria-hidden="true" className="size-3.5" />
            {projectZoneName(timeZone, locale)}
        </span>
    )
}
