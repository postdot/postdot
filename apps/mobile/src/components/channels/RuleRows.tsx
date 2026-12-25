import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'

import { typedAmount } from '../../lib/channel-rules'
import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { TextField } from '../primitives/TextField'

/** Tells whether what is typed under this name can be kept. */
export type Report = (name: string, valid: boolean) => void

/** What leaves the screen no longer keeps the rules from being saved. */
export function useReport(name: string, valid: boolean, report: Report) {
    useEffect(() => {
        report(name, valid)
        return () => report(name, true)
    }, [name, valid, report])
}

/** A limit: its name, the number and what it counts. */
export function AmountRow({
    name,
    label,
    unit,
    value,
    minimum,
    decimals = false,
    optional = false,
    disabled,
    report,
    onChange,
}: {
    readonly name: string
    readonly label: string
    readonly unit: string
    readonly value: number | null
    readonly minimum: number
    readonly decimals?: boolean
    /** Empty means no limit. */
    readonly optional?: boolean
    readonly disabled: boolean
    readonly report: Report
    readonly onChange: (value: number | null) => void
}) {
    const { say, theme, locale } = useApp()
    // What is typed stays as typed until the field is left; a refused one stays to be corrected.
    const [typed, setTyped] = useState<string | null>(null)
    const amountOf = (text: string) => {
        const amount = typedAmount(text, decimals)
        return amount === null || amount < minimum || amount > 1e12 ? null : amount
    }
    const accepts = (text: string) => (text.trim() === '' ? optional : amountOf(text) !== null)
    const valid = typed === null || accepts(typed)
    useReport(name, valid, report)
    const input = useRef<ComponentRef<typeof TextInput>>(null)
    const refusal = say('builder_invalid_number')
    return (
        <View style={{ paddingHorizontal: 16, paddingVertical: 6, gap: 4 }}>
            <Pressable
                accessible={false}
                disabled={disabled}
                onPress={() => input.current?.focus()}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                    }}>
                    {label}
                </Text>
                <TextInput
                    ref={input}
                    accessibilityLabel={`${label}, ${unit}`}
                    value={typed ?? (value === null ? '' : formatLocaleNumber(locale, value))}
                    editable={!disabled}
                    keyboardType={decimals ? 'decimal-pad' : 'number-pad'}
                    selectTextOnFocus
                    maxLength={14}
                    placeholder="–"
                    placeholderTextColor={theme.muted}
                    onFocus={() =>
                        setTyped(current => current ?? (value === null ? '' : String(value)))
                    }
                    onBlur={() => {
                        if (valid) setTyped(null)
                    }}
                    onChangeText={text => {
                        setTyped(text)
                        if (accepts(text)) onChange(amountOf(text))
                    }}
                    style={{
                        minWidth: 72,
                        minHeight: 44,
                        paddingHorizontal: 10,
                        textAlign: 'center',
                        borderRadius: RADIUS_SM,
                        borderWidth: 1,
                        borderColor: valid ? theme.recessed : theme.danger,
                        backgroundColor: theme.recessed,
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 16,
                        fontVariant: ['tabular-nums'],
                    }}
                />
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                    }}>
                    {unit}
                </Text>
            </Pressable>
            {valid ? null : (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {refusal}
                </Text>
            )}
        </View>
    )
}

/** A line of text the rules may refuse: what was typed stays, with the reason under it. */
export function CheckedField({
    name,
    value,
    take,
    report,
    ...field
}: {
    readonly name: string
    readonly label: string
    readonly value: string
    readonly disabled: boolean
    readonly placeholder?: string
    /** Keeps it, or says why not. */
    readonly take: (text: string) => string | null
    readonly report: Report
}) {
    const [refused, setRefused] = useState<{
        readonly text: string
        readonly why: string
    } | null>(null)
    useReport(name, refused === null, report)
    return (
        <TextField
            ltr
            label={field.label}
            value={refused?.text ?? value}
            editable={!field.disabled}
            {...(field.placeholder === undefined ? {} : { placeholder: field.placeholder })}
            {...(refused === null ? {} : { error: refused.why })}
            onChangeText={text => {
                const why = take(text)
                setRefused(why === null ? null : { text, why })
            }}
        />
    )
}
