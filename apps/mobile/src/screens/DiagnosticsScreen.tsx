import { buildAgentReportPrompt } from '@postdot/core/diagnostics-agent-prompt'
import * as Clipboard from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { RefreshControl, Text, View } from 'react-native'

import { FactRow } from '../components/FactRow'
import { useSending } from '../components/FormBody'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { ButtonGroup } from '../components/primitives/ButtonGroup'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { PageScroll } from '../components/primitives/PageScroll'
import { Block } from '../components/project/Block'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import {
    checkName,
    listProblems,
    readReport,
    runChecks,
    sourceName,
    statusWords,
    withOlder,
    type Checks,
    type CheckStatus,
    type Problem,
} from '../lib/diagnostics'
import { queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { saveTextFile } from '../lib/share'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'

/** Whether the installation works, what failed lately, and a report to get help with. */
export function DiagnosticsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, theme, client } = useApp()
    const [report, setReport] = useState<string | null>(null)
    const problems = useCachedQuery(client === null ? null : queryKeys.installationProblems(), () =>
        listProblems(client!)
    )
    const older = useSending(caught => say(refusalWord(caught)))
    const reporting = useSending(caught => say(refusalWord(caught)))
    if (client === null) return null
    const next = problems.data?.nextCursor ?? null
    return (
        <>
            <Page title={say('diagnostics_title')} onClose={onClose} query={problems}>
                {({ items }) => (
                    <PageScroll
                        contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={problems.isRefreshing}
                                onRefresh={() => void problems.refresh()}
                                tintColor={theme.action}
                            />
                        }>
                        <ChecksBlock />
                        <Block note={say('diagnostics_report_description')}>
                            <ActionButton
                                variant="secondary"
                                label={
                                    reporting.busy
                                        ? say('diagnostics_report_building')
                                        : say('diagnostics_report_preview')
                                }
                                loading={reporting.busy}
                                onPress={() =>
                                    void reporting.send(async () =>
                                        setReport(await readReport(client))
                                    )
                                }
                            />
                        </Block>
                        {reporting.error === null ? null : (
                            <ErrorBanner message={reporting.error} />
                        )}
                        <Block note={say('diagnostics_problems_description')}>
                            <GroupedSection title={say('diagnostics_problems_title')}>
                                {items.length === 0 ? (
                                    <FactRow title={say('diagnostics_problems_empty')} />
                                ) : (
                                    items.map(problem => (
                                        <ProblemRow key={problem.id} problem={problem} />
                                    ))
                                )}
                            </GroupedSection>
                        </Block>
                        {older.error === null ? null : <ErrorBanner message={older.error} />}
                        {next === null ? null : (
                            <ActionButton
                                variant="secondary"
                                label={say('diagnostics_problems_load_older')}
                                loading={older.busy}
                                onPress={() =>
                                    void older.send(async () => {
                                        const page = await listProblems(client, next)
                                        problems.mutate(now =>
                                            now === undefined ? page : withOlder(now, page)
                                        )
                                    })
                                }
                            />
                        )}
                    </PageScroll>
                )}
            </Page>
            {report === null ? null : (
                <ReportSheet report={report} onClose={() => setReport(null)} />
            )}
        </>
    )
}

function ChecksBlock() {
    const { say, theme, locale, client } = useApp()
    const [result, setResult] = useState<Checks | null>(null)
    const { busy, error, send } = useSending(caught => say(refusalWord(caught)))
    const count = (status: CheckStatus) =>
        result?.checks.filter(check => check.status === status).length ?? 0
    const colors: Readonly<Record<CheckStatus, string>> = {
        ok: theme.published,
        warning: theme.attention,
        failed: theme.danger,
        skipped: theme.muted,
    }
    return (
        <View style={{ gap: 12 }}>
            {result === null ? (
                <MutedText>{say('diagnostics_checks_description')}</MutedText>
            ) : (
                <GroupedSection title={say('diagnostics_checks_title')}>
                    <FactRow
                        title={
                            count('failed') > 0
                                ? say('diagnostics_checks_summary_failed', {
                                      count: count('failed'),
                                  })
                                : count('warning') > 0
                                  ? say('diagnostics_checks_summary_warning', {
                                        count: count('warning'),
                                    })
                                  : say('diagnostics_checks_summary_ok')
                        }
                        lines={[
                            say('diagnostics_checked_at', {
                                time: formatDateTime(locale, result.checkedAt),
                            }),
                        ]}
                    />
                    {result.checks.map(check => (
                        <FactRow
                            key={check.id}
                            title={checkName(check.id, say)}
                            word={say(statusWords[check.status])}
                            wordColor={colors[check.status]}
                            lines={[check.summary, check.detail, check.target]}
                        />
                    ))}
                </GroupedSection>
            )}
            {error === null ? null : <ErrorBanner message={error} />}
            <ActionButton
                variant={result === null ? 'primary' : 'secondary'}
                label={
                    busy
                        ? say('diagnostics_checks_running')
                        : result === null
                          ? say('diagnostics_checks_run')
                          : say('diagnostics_checks_rerun')
                }
                loading={busy}
                onPress={() => void send(async () => setResult(await runChecks(client!)))}
            />
        </View>
    )
}

function ProblemRow({ problem }: { readonly problem: Problem }) {
    const { say, locale, projects, openPublication, setProjectId } = useApp()
    const router = useRouter()
    const { projectId, subjectId, subjectType } = problem
    // The person administers the installation, not always the project it happened in.
    const reachable = projects.some(({ id }) => id === projectId)
    const open =
        projectId === null || !reachable
            ? null
            : subjectType === 'publication' && subjectId !== null
              ? {
                    hint: say('diagnostics_open_publication'),
                    go: () => openPublication(projectId, subjectId),
                }
              : subjectType === 'webhook'
                ? {
                      hint: say('diagnostics_open_webhooks'),
                      go: () =>
                          void setProjectId(projectId)
                              .then(() => router.push('/project-settings'))
                              .catch(() => showToast(say('api_action_unfinished'))),
                  }
                : null
    return (
        <FactRow
            title={say(sourceName(problem.source))}
            word={formatDateTime(locale, problem.occurredAt)}
            lines={[problem.message, problem.code]}
            {...(open === null ? {} : { hint: open.hint, onPress: open.go })}
        />
    )
}

/** The report is read before it goes anywhere. */
function ReportSheet({
    report,
    onClose,
}: {
    readonly report: string
    readonly onClose: () => void
}) {
    const { say, theme } = useApp()
    const copy = (text: string) =>
        void Clipboard.setStringAsync(text)
            .then(() => showToast(say('two_factor_copied')))
            .catch(() => showToast(say('api_action_unfinished')))
    async function download(text: string) {
        const day = new Date().toISOString().slice(0, 10)
        try {
            await saveTextFile(`postdot-diagnostics-${day}.txt`, 'text/plain', text)
        } catch {
            showToast(say('api_action_unfinished'))
        }
    }
    return (
        <BottomSheet visible onClose={onClose} title={say('diagnostics_report_title')}>
            <View style={{ gap: 14 }}>
                <MutedText>{say('diagnostics_report_review')}</MutedText>
                <ActionButton
                    icon="copy"
                    label={say('diagnostics_report_agent')}
                    onPress={() => copy(buildAgentReportPrompt(report))}
                />
                <MutedText>{say('diagnostics_report_agent_description')}</MutedText>
                <ButtonGroup>
                    <ActionButton
                        variant="secondary"
                        icon="copy"
                        label={say('common_copy')}
                        style={{ flex: 1 }}
                        onPress={() => copy(report)}
                    />
                    <ActionButton
                        variant="secondary"
                        icon="download"
                        label={say('diagnostics_report_download')}
                        style={{ flex: 1 }}
                        onPress={() => void download(report)}
                    />
                </ButtonGroup>
                <Text
                    style={{
                        direction: 'ltr',
                        color: theme.ink,
                        fontFamily: 'monospace',
                        fontSize: 12,
                        lineHeight: 18,
                    }}>
                    {report}
                </Text>
            </View>
        </BottomSheet>
    )
}
