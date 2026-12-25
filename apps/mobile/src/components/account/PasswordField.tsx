import { useState, type ComponentProps } from 'react'
import { Pressable, View } from 'react-native'

import { useApp } from '../../lib/state'
import { RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { TextField } from '../primitives/TextField'

/** A password, hidden until the person asks to read what they typed. */
export function PasswordField(
    props: Pick<
        ComponentProps<typeof TextField>,
        'label' | 'value' | 'onChangeText' | 'editable' | 'submit' | 'onSubmit' | 'inputRef'
    >
) {
    const { say, theme } = useApp()
    const [shown, setShown] = useState(false)
    return (
        <View>
            <TextField {...props} secureTextEntry={!shown} autoComplete="password" ltr />
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${shown ? say('auth_hide_password') : say('auth_show_password')}: ${props.label}`}
                hitSlop={4}
                onPress={() => setShown(now => !now)}
                // Writing stays left to right in a password, so its end is always on the right.
                style={({ pressed }) => ({
                    position: 'absolute',
                    right: 2,
                    bottom: 2,
                    width: 40,
                    height: 40,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: RADIUS,
                    backgroundColor: theme.recessed,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <SolarIcon name={shown ? 'eyeOff' : 'eye'} color={theme.muted} size={20} />
            </Pressable>
        </View>
    )
}
