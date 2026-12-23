import { Switch as SwitchPrimitive } from '@base-ui/react/switch'

import { cn } from '../lib/utils'

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
    return (
        <SwitchPrimitive.Root
            data-slot="switch"
            className={cn(
                // Exact even pixel geometry (20px track, 2px inset, 16px thumb) avoids
                // sub-pixel / odd-pixel vertical rounding drift in Firefox at 100% zoom.
                'group/switch relative inline-flex h-[20px] w-[36px] shrink-0 cursor-pointer items-center rounded-full bg-muted-foreground/70 p-[2px] transition-[background-color,box-shadow] duration-(--duration-fast) ease-(--ease-standard) outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-disabled:pointer-events-none data-disabled:opacity-50 data-checked:data-disabled:opacity-100',
                className
            )}
            {...props}>
            <SwitchPrimitive.Thumb
                data-slot="switch-thumb"
                className="pointer-events-none block size-[16px] translate-x-0 rounded-full bg-white shadow-xs transition-transform duration-(--duration-fast) ease-(--ease-standard) group-data-checked/switch:translate-x-[16px] rtl:group-data-checked/switch:-translate-x-[16px]"
            />
        </SwitchPrimitive.Root>
    )
}

export { Switch }
