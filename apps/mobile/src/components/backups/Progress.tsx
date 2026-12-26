import { View } from 'react-native'

import { formatFileSize } from '../../lib/media-library'
import { useApp } from '../../lib/state'
import { circle } from '../../lib/theme'
import { LoadingRow, MutedText } from '../ui'

/** How far a backup, a check or a restore is: one sentence, one line, and real sizes. */
export function Progress({
    label,
    doneBytes,
    totalBytes,
}: {
    readonly label: string
    readonly doneBytes: number
    readonly totalBytes: number
}) {
    const { say, theme, locale } = useApp()
    if (totalBytes <= 0) return <LoadingRow label={label} />
    const percent = Math.min(100, Math.round((doneBytes / totalBytes) * 100))
    return (
        <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={label}
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            style={{ gap: 8, paddingVertical: 8 }}>
            <MutedText style={{ color: theme.ink }}>{label}</MutedText>
            <View
                style={{
                    height: 6,
                    borderRadius: circle(6),
                    overflow: 'hidden',
                    backgroundColor: theme.recessed,
                }}>
                <View
                    style={{
                        width: `${Math.max(percent, 2)}%`,
                        height: 6,
                        borderRadius: circle(6),
                        backgroundColor: theme.action,
                    }}
                />
            </View>
            <MutedText>
                {say('backups_progress_label', {
                    done: formatFileSize(Math.min(doneBytes, totalBytes), locale),
                    total: formatFileSize(totalBytes, locale),
                })}
            </MutedText>
        </View>
    )
}
