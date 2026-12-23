import type { ReactNode, SVGProps } from 'react'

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

/* Plain shapes, at Solar's line weight: Solar only has them as frames for other glyphs. */
export const RectangleIcon = () => (
    <Glyph>
        <rect x="3.5" y="5.5" width="17" height="13" rx="1.5" />
    </Glyph>
)
export const EllipseIcon = () => (
    <Glyph>
        <circle cx="12" cy="12" r="8.5" />
    </Glyph>
)
export const LineIcon = () => (
    <Glyph>
        <path d="M4.5 19.5l15-15" />
    </Glyph>
)
export const ArrowIcon = () => (
    <Glyph>
        <path d="M4.5 19.5l15-15M10 4.5h9.5V14" />
    </Glyph>
)
export const RadiusIcon = () => (
    <Glyph>
        <path d="M4.5 19.5V12A7.5 7.5 0 0 1 12 4.5h7.5" />
    </Glyph>
)
export const LineHeightIcon = () => (
    <Glyph>
        <path d="M4 3.5h16M4 20.5h16M12 7.5v9M9.5 9.5L12 7l2.5 2.5M9.5 14.5L12 17l2.5-2.5" />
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
export const OpacityIcon = () => (
    <Glyph>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" />
    </Glyph>
)
export const TextIcon = () => (
    <Glyph>
        <path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6" />
    </Glyph>
)
export const BlurIcon = () => (
    <Glyph stroke="none" fill="currentColor">
        <circle cx="5" cy="5" r="1" />
        <circle cx="12" cy="5" r="1.4" />
        <circle cx="19" cy="5" r="1" />
        <circle cx="5" cy="12" r="1.4" />
        <circle cx="12" cy="12" r="2.6" />
        <circle cx="19" cy="12" r="1.4" />
        <circle cx="5" cy="19" r="1" />
        <circle cx="12" cy="19" r="1.4" />
        <circle cx="19" cy="19" r="1" />
    </Glyph>
)
