import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { useApp } from '../lib/state'
import { ActionButton } from './primitives/ActionButton'
import { BottomSheet } from './primitives/BottomSheet'
import { TextField } from './primitives/TextField'

/** Asks for a name, with the one it has to begin from. */
export function NameSheet({
    visible,
    title,
    label,
    name,
    placeholder,
    maxLength,
    onClose,
    onSave,
}: {
    readonly visible: boolean
    readonly title: string
    readonly label: string
    readonly name: string
    readonly placeholder?: string
    readonly maxLength: number
    readonly onClose: () => void
    readonly onSave: (name: string) => void
}) {
    const { say } = useApp()
    const [typed, setTyped] = useState(name)
    useEffect(() => {
        if (visible) setTyped(name)
    }, [visible, name])
    return (
        <BottomSheet visible={visible} onClose={onClose} title={title}>
            <View style={{ gap: 12 }}>
                <TextField
                    label={label}
                    value={typed}
                    onChangeText={text => setTyped(text.slice(0, maxLength))}
                    {...(placeholder === undefined ? {} : { placeholder })}
                    autoCapitalize="sentences"
                    submit="go"
                    onSubmit={() => onSave(typed)}
                />
                <ActionButton label={say('common_save')} onPress={() => onSave(typed)} />
            </View>
        </BottomSheet>
    )
}
