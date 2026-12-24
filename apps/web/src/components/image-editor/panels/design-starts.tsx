import { cn } from '@postdot/ui/lib/utils'
import { useState } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import { imageDesignPreviewUrl, type ImageDesign } from '@/lib/image-designs'
import * as m from '@/paraglide/messages.js'

import { Section } from './section'

export function DesignPicture({
    design,
    className,
}: {
    readonly design: ImageDesign
    readonly className?: string
}) {
    const [missing, setMissing] = useState(false)
    return missing ? (
        <span className={cn('block bg-surface-inset', className)} />
    ) : (
        <img
            alt=""
            loading="lazy"
            draggable={false}
            src={imageDesignPreviewUrl(design)}
            className={cn('bg-surface-inset object-contain', className)}
            onError={() => setMissing(true)}
        />
    )
}

/** What an empty page can begin from: a copy of a template, or a design to continue. */
export function DesignStarts({
    designs,
    onStart,
}: {
    readonly designs: readonly ImageDesign[]
    readonly onStart: (design: ImageDesign) => void
}) {
    const groups = [
        [m.image_templates_label(), designs.filter(design => design.isTemplate)],
        [m.image_designs_title(), designs.filter(design => !design.isTemplate)],
    ] as const
    return groups.map(([title, group]) =>
        group.length === 0 ? null : (
            <Section key={title} title={title}>
                <div className="grid grid-cols-3 gap-2">
                    {group.slice(0, 12).map(design => (
                        <ActionTooltip key={design.id} label={design.name}>
                            <button
                                type="button"
                                aria-label={design.name}
                                data-design-start={design.isTemplate ? 'template' : 'design'}
                                className="overflow-hidden rounded-md outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => onStart(design)}>
                                <DesignPicture
                                    design={design}
                                    className="aspect-square w-full p-1.5"
                                />
                            </button>
                        </ActionTooltip>
                    ))}
                </div>
            </Section>
        )
    )
}
