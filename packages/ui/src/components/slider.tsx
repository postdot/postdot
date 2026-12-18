import { Slider as SliderPrimitive } from '@base-ui/react/slider'

import { cn } from '../lib/utils'

function Slider({ className, ...props }: SliderPrimitive.Root.Props) {
    return (
        <SliderPrimitive.Root
            data-slot="slider"
            className={cn(
                'relative flex w-full touch-none items-center select-none data-disabled:pointer-events-none data-disabled:opacity-50',
                className
            )}
            {...props}
        />
    )
}

function SliderTrack({ className, ...props }: SliderPrimitive.Track.Props) {
    return (
        <SliderPrimitive.Track
            data-slot="slider-track"
            className={cn(
                'relative h-1 w-full grow overflow-hidden rounded-full bg-input',
                className
            )}
            {...props}
        />
    )
}

function SliderIndicator({ className, ...props }: SliderPrimitive.Indicator.Props) {
    return (
        <SliderPrimitive.Indicator
            data-slot="slider-indicator"
            className={cn('h-full bg-primary', className)}
            {...props}
        />
    )
}

function SliderThumb({ className, ...props }: SliderPrimitive.Thumb.Props) {
    return (
        <SliderPrimitive.Thumb
            data-slot="slider-thumb"
            className={cn(
                'block size-4 shrink-0 rounded-full border border-border bg-surface-raised shadow-control transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-ring data-disabled:pointer-events-none',
                className
            )}
            {...props}
        />
    )
}

function SliderControl({ className, ...props }: SliderPrimitive.Control.Props) {
    return (
        <SliderPrimitive.Control
            data-slot="slider-control"
            className={cn('flex w-full items-center py-1', className)}
            {...props}
        />
    )
}

export { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack }
