import { Switch as SwitchPrimitive } from '@base-ui/react/switch'

import { cn } from '../lib/utils'

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
    return (
        <SwitchPrimitive.Root
            data-slot="switch"
            className={cn(
                'group/switch relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full bg-accent shadow-field transition-[background-color,box-shadow] duration-(--duration-fast) ease-(--ease-standard) outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-disabled:pointer-events-none data-disabled:opacity-50 data-checked:data-disabled:opacity-100',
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
