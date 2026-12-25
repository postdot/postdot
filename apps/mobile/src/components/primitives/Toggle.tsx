import { Switch, type SwitchProps } from 'react-native'

import { useApp } from '../../lib/state'

/** The system's switch in Studio's colours: blue when on, and a thumb that shows in the dark. */
export function Toggle(props: Omit<SwitchProps, 'trackColor' | 'thumbColor'>) {
    const { theme, dark } = useApp()
    return (
        <Switch
            {...props}
            trackColor={{ false: dark ? '#5c5c5c' : '#a8a8a8', true: theme.accent }}
            thumbColor={dark && props.value === true ? theme.background : '#ffffff'}
            ios_backgroundColor={dark ? '#5c5c5c' : '#a8a8a8'}
        />
    )
}
