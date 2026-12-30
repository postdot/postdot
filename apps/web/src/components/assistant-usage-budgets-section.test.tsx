import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'

import type { AssistantBudgetsInput, AssistantUsage } from '@/lib/api'
import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import {
    AssistantAutomationsPauseRow,
    AssistantUsageBudgetsForm,
    AssistantUsageSummary,
    budgetsInputFromCaps,
    parseCap,
} from './assistant-usage-budgets-section'

const usage: AssistantUsage = {
    monthStart: 1767225600000,
    installation: { inputTokens: 8000, outputTokens: 4340, totalTokens: 12340, events: 56 },
    perUser: [
        {
            userId: 'user-ben',
            name: 'Ben',
            inputTokens: 900,
            outputTokens: 304,
            totalTokens: 1204,
            events: 3,
        },
        {
            userId: 'user-ada',
            name: 'Ada',
            inputTokens: 7100,
            outputTokens: 4036,
            totalTokens: 11136,
            events: 53,
        },
    ],
    monthlyImageGenerationCount: 3,
    budgets: {
        monthlyInstallationTokenCap: 100000,
        monthlyUserTokenCap: 5000,
        perRunTokenCap: null,
        monthlyImageGenerationCap: 20,
        automationsPaused: false,
        botsPerPerson: 5,
    },
}

function render(element: ReactNode): string {
    return renderToStaticMarkup(<LanguageProvider>{element}</LanguageProvider>)
}

describe('AssistantUsageSummary', () => {
    test('renders this month totals and per-person rows, largest first', () => {
        const html = render(
            <AssistantUsageSummary installation={usage.installation} perUser={usage.perUser} />
        )

        expect(html).toContain(m.assistant_budgets_month_label())
        expect(html).toContain(m.assistant_usage_total())
        expect(html).toContain(m.assistant_usage_input())
        expect(html).toContain(m.assistant_usage_output())
        expect(html).toContain(m.assistant_budgets_calls_label())
        expect(html).toContain('12,340')
        expect(html).toContain('8,000')
        expect(html).toContain('4,340')
        expect(html).toContain('11,136')
        expect(html).toContain('1,204')
        expect(html.indexOf('Ada')).toBeLessThan(html.indexOf('Ben'))
        expect(html).not.toContain('user-ada')
        expect(html).not.toContain('user-ben')
    })

    test('falls back to a former participant label when a person name is null', () => {
        const html = render(
            <AssistantUsageSummary
                installation={usage.installation}
                perUser={[
                    {
                        userId: 'user-former-123',
                        name: null,
                        inputTokens: 100,
                        outputTokens: 50,
                        totalTokens: 150,
                        events: 1,
                    },
                ]}
            />
        )

        expect(html).toContain(m.shared_former_participant())
        expect(html).not.toContain('user-former-123')
    })

    test('shows a plain empty state when nobody called the assistant this month', () => {
        const html = render(
            <AssistantUsageSummary
                installation={{ inputTokens: 0, outputTokens: 0, totalTokens: 0, events: 0 }}
                perUser={[]}
            />
        )

        expect(html).toContain(m.assistant_budgets_empty())
    })
})

describe('AssistantAutomationsPauseRow', () => {
    test('shows the saved paused state', () => {
        const html = render(<AssistantAutomationsPauseRow paused={true} onToggle={() => {}} />)

        expect(html).toContain(m.assistant_budgets_pause_label())
        expect(html).toContain(m.assistant_budgets_pause_description())
        expect(html).toContain('role="switch"')
        expect(html).toContain('aria-checked="true"')
        expect(html).not.toContain('aria-busy="true"')
    })

    test('keeps its label and reports busy while the pause save is in flight', () => {
        const html = render(
            <AssistantAutomationsPauseRow paused={false} pending={true} onToggle={() => {}} />
        )

        expect(html).toContain(m.assistant_budgets_pause_label())
        expect(html).toContain('aria-busy="true"')
        expect(html).toContain('aria-checked="false"')
    })
})

beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(() => {
    GlobalRegistrator.unregister()
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

let mounted: { readonly container: HTMLElement; readonly root: Root } | null = null

afterEach(async () => {
    if (mounted === null) return
    const { container, root } = mounted
    await act(async () => root.unmount())
    container.remove()
    mounted = null
})

async function mountForm(handlers: {
    onSaveBudgets?: (input: AssistantBudgetsInput) => Promise<AssistantUsage>
    onTogglePaused?: (paused: boolean) => Promise<AssistantUsage>
}) {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    mounted = { container, root }
    await act(async () => {
        root.render(
            <LanguageProvider>
                <AssistantUsageBudgetsForm
                    initial={usage}
                    onSaveBudgets={
                        handlers.onSaveBudgets ??
                        (async input => ({
                            ...usage,
                            budgets: {
                                monthlyInstallationTokenCap:
                                    input?.monthlyInstallationTokenCap ??
                                    usage.budgets.monthlyInstallationTokenCap,
                                monthlyUserTokenCap:
                                    input?.monthlyUserTokenCap ?? usage.budgets.monthlyUserTokenCap,
                                perRunTokenCap:
                                    input?.perRunTokenCap ?? usage.budgets.perRunTokenCap,
                                monthlyImageGenerationCap:
                                    input?.monthlyImageGenerationCap ??
                                    usage.budgets.monthlyImageGenerationCap,
                                automationsPaused: usage.budgets.automationsPaused,
                                botsPerPerson: usage.budgets.botsPerPerson,
                            },
                        }))
                    }
                    onTogglePaused={
                        handlers.onTogglePaused ??
                        (async paused => ({
                            ...usage,
                            budgets: { ...usage.budgets, automationsPaused: paused },
                        }))
                    }
                />
            </LanguageProvider>
        )
    })
    return container
}

async function submitForm(container: HTMLElement) {
    const form = container.querySelector('form')
    if (form === null) throw new Error('No form')
    await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
}

function saveButton(container: HTMLElement): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>('form button[type="submit"]')
    if (button === null) throw new Error('No save button')
    return button
}

function pauseSwitch(container: HTMLElement): HTMLButtonElement {
    const control = container.querySelector<HTMLButtonElement>('[role="switch"]')
    if (control === null) throw new Error('No pause switch')
    return control
}

describe('budgetsInputFromCaps', () => {
    test('converts blank fields to null for unlimited and keeps whole numbers', () => {
        expect(
            budgetsInputFromCaps(
                {
                    monthlyInstallationTokenCap: '',
                    monthlyUserTokenCap: '5000',
                    perRunTokenCap: '250',
                    monthlyImageGenerationCap: '',
                },
                'en'
            )
        ).toEqual({
            monthlyInstallationTokenCap: null,
            monthlyUserTokenCap: 5000,
            perRunTokenCap: 250,
            monthlyImageGenerationCap: null,
        })
        expect(parseCap('   ', 'en')).toBeNull()
        expect(parseCap('1,000', 'en')).toBe(1000)
    })

    test('rejects zero, fractions and text so the form sends nothing', () => {
        expect(parseCap('0', 'en')).toBeUndefined()
        expect(parseCap('2.5', 'en')).toBeUndefined()
        expect(parseCap('abc', 'en')).toBeUndefined()
        expect(
            budgetsInputFromCaps(
                {
                    monthlyInstallationTokenCap: '100000',
                    monthlyUserTokenCap: '5000',
                    perRunTokenCap: '0',
                    monthlyImageGenerationCap: '20',
                },
                'en'
            )
        ).toBeUndefined()
        expect(
            budgetsInputFromCaps(
                {
                    monthlyInstallationTokenCap: '100000',
                    monthlyUserTokenCap: '5000',
                    perRunTokenCap: '250',
                    monthlyImageGenerationCap: '0',
                },
                'en'
            )
        ).toBeUndefined()
    })
})

describe('AssistantUsageBudgetsForm', () => {
    test('submits the saved caps, with a blank field as null for unlimited', async () => {
        let submitted: AssistantBudgetsInput | undefined
        const container = await mountForm({
            onSaveBudgets: async input => {
                submitted = input
                return {
                    ...usage,
                    budgets: {
                        monthlyInstallationTokenCap: input?.monthlyInstallationTokenCap ?? null,
                        monthlyUserTokenCap: input?.monthlyUserTokenCap ?? null,
                        perRunTokenCap: input?.perRunTokenCap ?? null,
                        monthlyImageGenerationCap: input?.monthlyImageGenerationCap ?? null,
                        automationsPaused: false,
                        botsPerPerson: input?.botsPerPerson ?? 5,
                    },
                }
            },
        })

        // Nothing edited yet, so there is nothing to save.
        expect(saveButton(container).disabled).toBe(true)
        await submitForm(container)

        expect(submitted).toEqual({
            monthlyInstallationTokenCap: 100000,
            monthlyUserTokenCap: 5000,
            perRunTokenCap: null,
            monthlyImageGenerationCap: 20,
            botsPerPerson: 5,
        })
        expect(saveButton(container).textContent?.trim()).toBe(m.common_save())
        expect(container.textContent).toContain(m.assistant_budgets_image_cap_label())
        expect(container.textContent).toContain(
            m.assistant_budgets_image_count_message({ count: '3' })
        )
    })

    test('keeps the save label stable with aria-busy while saving', async () => {
        const container = await mountForm({
            onSaveBudgets: () => new Promise<AssistantUsage>(() => {}),
        })

        await submitForm(container)

        const button = saveButton(container)
        expect(button.textContent?.trim()).toBe(m.common_save())
        expect(button.getAttribute('aria-busy')).toBe('true')
    })

    test('toggles the automations pause at once', async () => {
        const seen: boolean[] = []
        const container = await mountForm({
            onTogglePaused: async paused => {
                seen.push(paused)
                return { ...usage, budgets: { ...usage.budgets, automationsPaused: paused } }
            },
        })

        await act(async () => pauseSwitch(container).click())

        expect(seen).toEqual([true])
        expect(pauseSwitch(container).getAttribute('aria-checked')).toBe('true')
    })

    test('rolls the pause switch back when the save fails', async () => {
        const container = await mountForm({
            onTogglePaused: async () => {
                throw new Error('offline')
            },
        })

        await act(async () => pauseSwitch(container).click())

        expect(pauseSwitch(container).getAttribute('aria-checked')).toBe('false')
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
            m.assistant_budgets_save_failed_message()
        )
    })
})
