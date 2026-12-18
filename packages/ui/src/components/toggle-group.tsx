import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group'

import { cn } from '../lib/utils'

function ToggleGroup({ className, ...props }: ToggleGroupPrimitive.Props<string>) {
    return (
        <ToggleGroupPrimitive
            data-slot="toggle-group"
            className={cn('flex items-center', className)}
            {...props}
        />
    )
}

function ToggleGroupItem({ className, ...props }: Toggle.Props<string>) {
    return (
        <Toggle
            data-slot="toggle-group-item"
            className={cn(
                'inline-flex h-8 items-center justify-center gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-pressed:bg-accent data-pressed:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-4',
                className
            )}
            {...props}
        />
    )
}

export { ToggleGroup, ToggleGroupItem }
