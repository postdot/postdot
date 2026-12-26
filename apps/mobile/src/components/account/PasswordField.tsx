import { useState, type ComponentProps } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { TextField } from '../primitives/TextField'

/** A password or a secret, hidden until the person asks to read what they typed. */
export function PasswordField({
    hint,
    error,
    ...props
}: Pick<
    ComponentProps<typeof TextField>,
    | 'label'
    | 'value'
    | 'onChangeText'
    | 'editable'
    | 'submit'
    | 'onSubmit'
    | 'inputRef'
    | 'autoComplete'
    | 'hint'
    | 'error'
>) {
    const { say, theme, locale } = useApp()
    const [shown, setShown] = useState(false)
    const note = error ?? hint
    const field = (
        <View>
            <TextField
                autoComplete="password"
                {...props}
                invalid={error !== undefined}
                secureTextEntry={!shown}
                ltr
            />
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
    if (note === undefined) return field
    // Under the field and not in it: the eye stands on the last line of the field.
    return (
        <View style={{ gap: 8 }}>
            {field}
            <Text
                {...(error === undefined ? {} : { accessibilityLiveRegion: 'polite' })}
                style={{
                    color: error === undefined ? theme.muted : theme.danger,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                }}>
                {note}
            </Text>
        </View>
    )
}
