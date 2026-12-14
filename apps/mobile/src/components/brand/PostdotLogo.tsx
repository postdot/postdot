import type { ReactElement } from 'react'
import Svg, { Path } from 'react-native-svg'

import { postdotMarkHeadPath, postdotMarkTailPath, postdotMarkViewBox } from './postdot-mark'

/**
 * The official Postdot mark (packages/ui/src/components/postdot-logo.tsx),
 * drawn with react-native-svg. The tail keeps the web mark's 42 percent
 * opacity; the head uses the even-odd rule so the eyes stay punched out.
 */
export function PostdotLogo({
    size = 24,
    color = '#1c1c1c',
    accessibilityLabel,
}: {
    readonly size?: number
    readonly color?: string
    readonly accessibilityLabel?: string
}): ReactElement {
    return (
        <Svg
            width={size}
            height={size}
            viewBox={postdotMarkViewBox}
            fill="none"
            accessibilityLabel={accessibilityLabel}
            accessible={accessibilityLabel !== undefined}
            accessibilityRole={accessibilityLabel !== undefined ? 'image' : undefined}>
            <Path d={postdotMarkTailPath} fill={color} opacity={0.42} />
            <Path d={postdotMarkHeadPath} fill={color} fillRule="evenodd" clipRule="evenodd" />
        </Svg>
    )
}
