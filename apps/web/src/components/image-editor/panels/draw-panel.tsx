import { MAX_STROKE_SIZE, type StrokeTool } from '@postdot/image-model'
import { ToggleGroup, ToggleGroupItem } from '@postdot/ui/components/toggle-group'
import { EraserIcon } from '@solar-icons/react/linear/eraser'
import { PaintBrushIcon } from '@solar-icons/react/linear/paint-brush'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { PenToolIcon } from '@solar-icons/react/linear/pen-tool'
import type { ReactNode } from 'react'

import * as m from '@/paraglide/messages.js'

import type { StrokeLook } from '../canvas/image-canvas'
import { ColorField } from './color-picker'
import { ThicknessIcon } from './editor-icons'
import { NumberField } from './number-field'
import { row, Section, segment, segments } from './section'

export const STROKE_TOOLS: [StrokeTool, () => string, ReactNode, string][] = [
    ['pencil', () => m.image_pencil_label(), <PenIcon aria-hidden="true" />, 'Shift P'],
    ['brush', () => m.image_brush_label(), <PaintBrushIcon aria-hidden="true" />, 'D'],
    ['eraser', () => m.image_eraser_label(), <EraserIcon aria-hidden="true" />, 'E'],
]

/** Every way to draw a line, as the toolbar offers them. */
export const DRAW_TOOLS: [StrokeTool | 'pen', () => string, ReactNode, string][] = [
    ['pen', () => m.image_pen_label(), <PenToolIcon aria-hidden="true" />, 'P'],
    ...STROKE_TOOLS,
]

/** What the next stroke will be, while one draws. */
export function DrawPanel({
    tool,
    look,
    used,
    onTool,
    onColor,
    onSize,
}: {
    readonly tool: StrokeTool
    readonly look: StrokeLook
    readonly used: readonly string[]
    readonly onTool: (tool: StrokeTool) => void
    readonly onColor: (color: string) => void
    readonly onSize: (size: number) => void
}) {
    const nothing = () => undefined
    return (
        <Section title={m.image_draw_label()}>
            <ToggleGroup
                dir="ltr"
                aria-label={m.image_draw_label()}
                className={segments}
                value={[tool]}
                onValueChange={([next]) => {
                    if (next) onTool(next as StrokeTool)
                }}>
                {STROKE_TOOLS.map(([value, label, icon]) => (
                    <ToggleGroupItem
                        key={value}
                        value={value}
                        aria-label={label()}
                        className={segment}>
                        {icon}
                    </ToggleGroupItem>
                ))}
            </ToggleGroup>
            <div className={tool === 'eraser' ? 'flex' : row}>
                {tool === 'eraser' ? null : (
                    <ColorField
                        label={m.image_color_label()}
                        value={look.color}
                        used={used}
                        onStart={nothing}
                        onChange={onColor}
                        onEnd={nothing}
                    />
                )}
                <NumberField
                    label={m.image_thickness_label()}
                    mark={<ThicknessIcon />}
                    value={look.size}
                    min={1}
                    max={MAX_STROKE_SIZE}
                    onChange={onSize}
                    onScrubStart={nothing}
                    onScrubEnd={nothing}
                />
            </div>
            {tool === 'eraser' ? (
                <p className="text-xs text-muted-foreground">{m.image_eraser_hint()}</p>
            ) : null}
        </Section>
    )
}
