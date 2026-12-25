import type { ReactNode } from 'react'
import { View } from 'react-native'

import { MutedText } from '../ui'

/** A group with one quiet sentence below it. */
export function Block({ note, children }: { readonly note: string; readonly children: ReactNode }) {
    return (
        <View style={{ gap: 8 }}>
            {children}
            <View style={{ paddingHorizontal: 4 }}>
                <MutedText>{note}</MutedText>
            </View>
        </View>
    )
}
