import { linkedInGlyphs, type PostAction } from '@postdot/post-look'

export default function Glyph({ action }: { readonly action: PostAction }) {
    const { path, viewBox } = linkedInGlyphs[action]
    return (
        <svg
            aria-hidden="true"
            viewBox={viewBox}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round">
            <path d={path} />
        </svg>
    )
}
