import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useState } from 'react'
import { Platform, View } from 'react-native'

import { formatTimeOnly, localeTag } from '../lib/dates'
import { useApp } from '../lib/state'
import { SettingsRow } from './primitives/SettingsRow'
import { PickerRow } from './ui'

const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 0, 5, hour, minute))

/** A time of day without a date, asked with the phone's own clock. */
export function TimeRow({
    label,
    hour,
    minute,
    disabled = false,
    inList = false,
    onChange,
}: {
    readonly label: string
    readonly hour: number
    readonly minute: number
    readonly disabled?: boolean
    /** Among the rows of a group, which has a surface of its own. */
    readonly inList?: boolean
    readonly onChange: (hour: number, minute: number) => void
}) {
    const { locale } = useApp()
    const [asking, setAsking] = useState(false)
    const Row = inList ? SettingsRow : PickerRow
    const take = (picked: Date | undefined) => {
        if (picked !== undefined) onChange(picked.getUTCHours(), picked.getUTCMinutes())
    }
    return (
        <View>
            <Row
                label={label}
                value={formatTimeOnly(locale, at(hour, minute).getTime(), 'UTC')}
                disabled={disabled}
                onPress={() => {
                    if (Platform.OS !== 'android') setAsking(current => !current)
                    else
                        DateTimePickerAndroid.open({
                            value: at(hour, minute),
                            mode: 'time',
                            timeZoneName: 'UTC',
                            onChange: (event, picked) => {
                                if (event.type === 'set') take(picked)
                            },
                        })
                }}
            />
            {asking ? (
                <DateTimePicker
                    value={at(hour, minute)}
                    mode="time"
                    locale={localeTag(locale)}
                    timeZoneName="UTC"
                    onChange={(_event, picked) => take(picked)}
                />
            ) : null}
        </View>
    )
}
