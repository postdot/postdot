import type { ReactNode, SVGProps } from 'react'

export { ArrowRightUpIcon as ArrowIcon } from '@solar-icons/react/linear/arrow-right-up'
export { EllipseIcon } from '@solar-icons/react/linear/ellipse'
export { OpacityIcon } from '@solar-icons/react/linear/opacity'
export { ParagraphSpacingIcon as LineHeightIcon } from '@solar-icons/react/linear/paragraph-spacing'
export { RadialBlurIcon as BlurIcon } from '@solar-icons/react/linear/radial-blur'
export { RectangleIcon } from '@solar-icons/react/linear/rectangle'
export { TextFormatIcon as TextIcon } from '@solar-icons/react/linear/text-format'

function Glyph({ children, ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            {...props}>
            {children}
        </svg>
    )
}

/* What Solar does not have yet, at its line weight: solar-icons#819. */
export const LineIcon = () => (
    <Glyph>
        <path d="M4.5 19.5l15-15" />
    </Glyph>
)
export const RadiusIcon = () => (
    <Glyph>
        <path d="M4.5 19.5V12A7.5 7.5 0 0 1 12 4.5h7.5" />
    </Glyph>
)
export const ThicknessIcon = () => (
    <Glyph>
        <path d="M4 6h16" strokeWidth="1" />
        <path d="M4 11h16" strokeWidth="2" />
        <path d="M4 17.5h16" strokeWidth="3.5" />
    </Glyph>
)
export const AngleIcon = () => (
    <Glyph>
        <path d="M19.5 19.5h-15L15 5M12.5 19.5a8 8 0 0 0-3.2-6.4" />
    </Glyph>
)
