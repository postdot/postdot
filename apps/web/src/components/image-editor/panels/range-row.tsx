import {
    Slider,
    SliderControl,
    SliderIndicator,
    SliderThumb,
    SliderTrack,
} from '@postdot/ui/components/slider'
import { cn } from '@postdot/ui/lib/utils'
import { useRef } from 'react'

/** A named slider around zero. Clicking its value puts it back. */
export function RangeRow({
    label,
    value,
    min = -100,
    max = 100,
    step = 1,
    suffix = '',
    className,
    onStart,
    onChange,
    onEnd,
}: {
    readonly label: string
    readonly value: number
    readonly min?: number
    readonly max?: number
    readonly step?: number
    readonly suffix?: string
    readonly className?: string
    readonly onStart: () => void
    readonly onChange: (value: number) => void
    readonly onEnd: () => void
}) {
    const sliding = useRef(false)
    const pointing = useRef(false)
    const center = min < 0 ? (-min / (max - min)) * 100 : 0
    const share = ((value - min) / (max - min)) * 100

    function change(next: number) {
        if (!sliding.current) {
            sliding.current = true
            onStart()
        }
        onChange(next)
    }

    function end() {
        if (!sliding.current) return
        sliding.current = false
        onEnd()
    }

    return (
        <div className={cn('grid gap-0.5', className)}>
            <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">{label}</span>
                <button
                    type="button"
                    disabled={value === 0}
                    aria-label={`${label}, 0`}
                    className="rounded-sm px-1 tabular-nums outline-none hover:not-disabled:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring disabled:text-muted-foreground"
                    onClick={() => {
                        change(0)
                        end()
                    }}>
                    {value > 0 && min < 0 ? '+' : ''}
                    {Math.round(value * 10) / 10}
                    {suffix}
                </button>
            </div>
            <Slider
                value={value}
                min={min}
                max={max}
                step={step}
                onValueChange={next => {
                    const single = Array.isArray(next) ? next[0] : next
                    if (typeof single !== 'number') return
                    // A small catch at zero, where people aim. Keys go by exact steps.
                    const near = min < 0 && Math.abs(single) < (max - min) / 80
                    change(pointing.current && near ? 0 : single)
                }}
                onPointerDownCapture={() => {
                    pointing.current = true
                }}
                onKeyDownCapture={() => {
                    pointing.current = false
                }}
                onValueCommitted={end}>
                <SliderControl className="h-6 pointer-coarse:h-9">
                    <SliderTrack className="overflow-visible">
                        {min < 0 ? (
                            <span
                                aria-hidden="true"
                                className="absolute inset-y-0 rounded-full bg-primary"
                                style={{
                                    insetInlineStart: `${Math.min(center, share)}%`,
                                    width: `${Math.abs(share - center)}%`,
                                }}
                            />
                        ) : (
                            <SliderIndicator />
                        )}
                        <SliderThumb
                            aria-label={label}
                            className="size-3.5 border-0 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.22),0_1px_3px_rgb(0_0_0/0.3)]"
                        />
                    </SliderTrack>
                </SliderControl>
            </Slider>
        </div>
    )
}
