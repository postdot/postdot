import Svg, { Path } from 'react-native-svg'

import { SolarIcon, type IconName } from '../Icon'

/** The marks of the two services Postdot reads repositories from (Simple Icons, CC0). */
const marks = {
    github: 'M12 .297c-6.63 0-12 5.373-12 12c0 5.303 3.438 9.8 8.205 11.385c.6.113.82-.258.82-.577c0-.285-.01-1.04-.015-2.04c-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729c1.205.084 1.838 1.236 1.838 1.236c1.07 1.835 2.809 1.305 3.495.998c.108-.776.417-1.305.76-1.605c-2.665-.3-5.466-1.332-5.466-5.93c0-1.31.465-2.38 1.235-3.22c-.135-.303-.54-1.523.105-3.176c0 0 1.005-.322 3.3 1.23c.96-.267 1.98-.399 3-.405c1.02.006 2.04.138 3 .405c2.28-1.552 3.285-1.23 3.285-1.23c.645 1.653.24 2.873.12 3.176c.765.84 1.23 1.91 1.23 3.22c0 4.61-2.805 5.625-5.475 5.92c.42.36.81 1.096.81 2.22c0 1.606-.015 2.896-.015 3.286c0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12',
    gitlab: 'm23.6 9.593l-.033-.086L20.3.98a.85.85 0 0 0-.336-.405a.875.875 0 0 0-1 .054a.9.9 0 0 0-.29.44L16.47 7.818H7.537L5.333 1.07a.86.86 0 0 0-.29-.441a.875.875 0 0 0-1-.054a.86.86 0 0 0-.336.405L.433 9.502l-.032.086a6.066 6.066 0 0 0 2.012 7.01l.01.009l.03.021l4.977 3.727l2.462 1.863l1.5 1.132a1.01 1.01 0 0 0 1.22 0l1.499-1.132l2.461-1.863l5.006-3.75l.013-.01a6.07 6.07 0 0 0 2.01-7.002',
} as const

const icons: Readonly<Record<string, IconName>> = {
    site: 'globe',
    page: 'document',
    file: 'file',
    note: 'note',
}

/** What a source is: the mark of its service for a repository, a line icon for the rest. */
export function SourceMark({
    kind,
    address,
    size = 20,
    color,
}: {
    readonly kind: string
    readonly address: string | null
    readonly size?: number
    readonly color: string
}) {
    if (kind !== 'repository')
        return <SolarIcon name={icons[kind] ?? 'document'} size={size} color={color} />
    const service = address?.startsWith('https://gitlab.com/') ? 'gitlab' : 'github'
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
            <Path d={marks[service]} fill={color} />
        </Svg>
    )
}
