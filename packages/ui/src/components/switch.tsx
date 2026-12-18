import { Switch as SwitchPrimitive } from '@base-ui/react/switch'

import { cn } from '../lib/utils'

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
    return (
        <SwitchPrimitive.Root
            data-slot="switch"
            className={cn(
                // An off switch is a control, so its track has to be perceivable on the card it
                // sits on. A muted-foreground track keeps 3:1 against the raised surface in both
                // themes (QA2A-14), where the old accent fill measured about 1.2:1.
                'group/switch relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full bg-muted-foreground/70 shadow-field transition-[background-color,box-shadow] duration-(--duration-fast) ease-(--ease-standard) outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-disabled:pointer-events-none data-disabled:opacity-50 data-checked:data-disabled:opacity-100',
                className
            )}
            {...props}>
            <SwitchPrimitive.Thumb
                data-slot="switch-thumb"
                className="pointer-events-none block size-4 translate-x-0.75 rounded-full bg-white shadow-control transition-transform duration-(--duration-fast) ease-(--ease-standard) group-data-checked/switch:translate-x-5.25"
            />
        </SwitchPrimitive.Root>
    )
}

export { Switch }
