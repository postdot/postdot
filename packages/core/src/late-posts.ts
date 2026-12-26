/** Minutes after its planned time during which a post still leaves, unless the project says otherwise. */
export const defaultLatePostLimitMinutes = 6 * 60
export const minimumLatePostLimitMinutes = 5
export const maximumLatePostLimitMinutes = 30 * 24 * 60

/** The choices interfaces offer; the API takes any number of minutes in between. */
export const latePostLimitChoices = [15, 60, 180, 360, 720, 1440, null] as const

/**
 * Why a post that missed its time stopped, as stored and as API, CLI and MCP clients read it.
 * Studio and the phone recognize it and say it in the person's language.
 */
export const latePostErrorMessage =
    'Not published: its planned time had passed by more than the project allows. Publish it now, choose a new time or cancel it.'

export const isLatePost = (publication: {
    readonly state: string
    readonly errorMessage?: string | null
}): boolean => publication.state === 'failed' && publication.errorMessage === latePostErrorMessage

/** "6 hours" in the words of the language. */
export function latePostLimitText(minutes: number, locale: string): string {
    const [value, unit] =
        minutes % 1440 === 0
            ? [minutes / 1440, 'day']
            : minutes % 60 === 0
              ? [minutes / 60, 'hour']
              : [minutes, 'minute']
    return new Intl.NumberFormat(locale, {
        style: 'unit',
        unit: unit as string,
        unitDisplay: 'long',
    }).format(value as number)
}

/** The choices to offer, with the limit in force when it was set to something else elsewhere. */
export function latePostLimitOptions(current: number | null): readonly (number | null)[] {
    if ((latePostLimitChoices as readonly (number | null)[]).includes(current))
        return latePostLimitChoices
    const minutes = [...latePostLimitChoices, current].filter(one => one !== null)
    return [...minutes.sort((one, other) => one - other), null]
}
