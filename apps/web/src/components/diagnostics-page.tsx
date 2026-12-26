import { buildAgentReportPrompt } from '@postdot/core/diagnostics-agent-prompt'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { CloseIcon } from '@solar-icons/react/bold/close'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { HeartPulseIcon } from '@solar-icons/react/linear/heart-pulse'
import { MinusIcon } from '@solar-icons/react/linear/minus'
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'

import { EmptyState } from '@/components/empty-state'
import { CopyButton } from '@/components/secret-box'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsSection,
} from '@/components/settings-layout'
import { StatusText, type StatusTone } from '@/components/status-text'
import { api, formatApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type CheckResult = Awaited<ReturnType<typeof api.runDiagnosticChecks>>['checks'][number]
type Problem = Awaited<ReturnType<typeof api.listDiagnosticProblems>>['items'][number]

export function DiagnosticsPage() {
    useLanguage()
    return (
        <SettingsPage title={m.diagnostics_title()}>
            <ChecksSection />
            <ProblemsSection />
            <ReportSection />
        </SettingsPage>
    )
}

const statusTone: Record<CheckResult['status'], StatusTone> = {
    ok: 'positive',
    warning: 'attention',
    failed: 'critical',
    skipped: 'neutral',
}

function statusLabel(status: CheckResult['status']) {
    switch (status) {
        case 'ok':
            return m.diagnostics_status_ok()
        case 'warning':
            return m.diagnostics_status_warning()
        case 'failed':
            return m.diagnostics_status_failed()
        default:
            return m.diagnostics_status_skipped()
    }
}

function StatusIcon({ status }: { readonly status: CheckResult['status'] }) {
    const className = 'size-[18px] shrink-0'
    if (status === 'ok')
        return <CheckIcon aria-hidden="true" className={`${className} text-state-published`} />
    if (status === 'warning')
        return (
            <DangerTriangleIcon
                aria-hidden="true"
                className={`${className} text-state-attention`}
            />
        )
    if (status === 'failed')
        return <CloseIcon aria-hidden="true" className={`${className} text-state-failed`} />
    return <MinusIcon aria-hidden="true" className={`${className} text-muted-foreground`} />
}

function checkTitle(id: string): string {
    if (id.startsWith('platform:')) {
        const platform = id.slice('platform:'.length)
        return m.diagnostics_check_platform({
            platform: platform.charAt(0).toUpperCase() + platform.slice(1),
        })
    }
    switch (id) {
        case 'database':
            return m.diagnostics_check_database()
        case 'runtimes':
            return m.diagnostics_check_runtimes()
        case 'assistant':
            return m.assistant_title()
        case 'recovery_hold':
            return m.diagnostics_check_recovery()
        case 'media_storage':
            return m.diagnostics_check_media()
        case 'email':
            return m.diagnostics_check_email()
        case 'single_sign_on':
            return m.diagnostics_check_sso()
        case 'platforms':
            return m.diagnostics_check_platforms()
        case 'clock':
            return m.diagnostics_check_clock()
        case 'disk_space':
            return m.diagnostics_check_disk()
        case 'telemetry':
            return m.diagnostics_check_telemetry()
        default:
            return id
    }
}

// Problems first, then what is fine, then what does not apply.
const statusOrder: Record<CheckResult['status'], number> = {
    failed: 0,
    warning: 1,
    ok: 2,
    skipped: 3,
}

function ChecksSection() {
    const { locale } = useLanguage()
    const run = useMutation({ mutationFn: api.runDiagnosticChecks })
    const result = run.data
    const checks = [...(result?.checks ?? [])].sort(
        (a, b) => statusOrder[a.status] - statusOrder[b.status]
    )
    const failing = checks.filter(check => check.status === 'failed').length
    const warnings = checks.filter(check => check.status === 'warning').length
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

    return (
        <SettingsSection
            id="diagnostics-checks"
            title={m.diagnostics_checks_title()}
            info={m.diagnostics_checks_description()}
            action={
                <Button
                    size="sm"
                    variant={result ? 'outline' : 'default'}
                    disabled={run.isPending}
                    onClick={() => run.mutate()}>
                    {run.isPending
                        ? m.diagnostics_checks_running()
                        : result
                          ? m.diagnostics_checks_rerun()
                          : m.diagnostics_checks_run()}
                </Button>
            }>
            {run.isError ? <SettingsErrorState message={formatApiError(run.error)} /> : null}
            {result ? (
                <>
                    <p role="status" className="text-sm">
                        {failing > 0
                            ? m.diagnostics_checks_summary_failed({
                                  count: failing,
                              })
                            : warnings > 0
                              ? m.diagnostics_checks_summary_warning({
                                    count: warnings,
                                })
                              : m.diagnostics_checks_summary_ok()}{' '}
                        <span className="text-muted-foreground">
                            {m.diagnostics_checked_at({
                                time: formatDateTime(result.checkedAt, timeZone, locale),
                            })}
                        </span>
                    </p>
                    <SettingsCard>
                        {checks.map(check => (
                            <div
                                key={check.id}
                                className="flex items-start gap-3 px-4 py-3"
                                data-diagnostic-check={check.id}>
                                <span className="mt-0.5">
                                    <StatusIcon status={check.status} />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                                        <span className="text-sm font-medium">
                                            {checkTitle(check.id)}
                                        </span>
                                        <StatusText tone={statusTone[check.status]}>
                                            {statusLabel(check.status)}
                                        </StatusText>
                                    </span>
                                    <span className="mt-0.5 block text-xs text-muted-foreground">
                                        {check.summary}
                                    </span>
                                    {check.detail ? (
                                        <span className="mt-1 block font-mono text-xs break-words text-muted-foreground">
                                            {check.detail}
                                        </span>
                                    ) : null}
                                    {check.target ? (
                                        <span className="mt-1 block font-mono text-xs break-words text-muted-foreground">
                                            {check.target}
                                        </span>
                                    ) : null}
                                </span>
                            </div>
                        ))}
                    </SettingsCard>
                </>
            ) : run.isPending ? null : (
                <EmptyState
                    icon={<HeartPulseIcon aria-hidden="true" />}
                    layout="compact"
                    title={m.diagnostics_checks_empty()}
                />
            )}
        </SettingsSection>
    )
}

function sourceLabel(source: Problem['source']) {
    switch (source) {
        case 'publication':
            return m.diagnostics_source_publication()
        case 'webhook':
            return m.diagnostics_source_webhook()
        case 'email':
            return m.diagnostics_source_email()
        case 'media':
            return m.diagnostics_source_media()
        case 'sign_in':
            return m.diagnostics_source_sign_in()
        case 'storage':
            return m.diagnostics_source_storage()
        case 'request':
            return m.diagnostics_source_request()
        default:
            return m.diagnostics_source_worker()
    }
}

function ProblemLink({ problem }: { readonly problem: Problem }): ReactNode {
    if (problem.projectId === null) return null
    if (problem.subjectType === 'publication' && problem.subjectId !== null) {
        return (
            <Link
                className="text-xs font-medium underline-offset-4 hover:underline"
                to="/dashboard/projects/$projectId/publications/$publicationId"
                params={{ projectId: problem.projectId, publicationId: problem.subjectId }}>
                {m.diagnostics_open_publication()}
            </Link>
        )
    }
    if (problem.subjectType === 'webhook') {
        return (
            <Link
                className="text-xs font-medium underline-offset-4 hover:underline"
                to="/dashboard/projects/$projectId/settings"
                params={{ projectId: problem.projectId }}>
                {m.diagnostics_open_webhooks()}
            </Link>
        )
    }
    return null
}

function ProblemsSection() {
    const { locale } = useLanguage()
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const problems = useInfiniteQuery({
        queryKey: ['diagnostics', 'problems'],
        initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam }) =>
            api.listDiagnosticProblems({
                limit: 50,
                ...(pageParam === undefined ? {} : { before: pageParam }),
            }),
        getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    })
    const items = [
        ...new Map(
            (problems.data?.pages.flatMap(page => page.items) ?? []).map(item => [item.id, item])
        ).values(),
    ]
    // Captured before the pending/error branches narrow the query result: a
    // failed next-page fetch keeps the loaded pages and surfaces here.
    const pageError: unknown = problems.error

    return (
        <SettingsSection
            id="diagnostics-problems"
            title={m.diagnostics_problems_title()}
            info={m.diagnostics_problems_description()}>
            {problems.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : problems.isError ? (
                <SettingsErrorState
                    message={formatApiError(problems.error)}
                    onRetry={() => void problems.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : items.length === 0 ? (
                <EmptyState
                    icon={<CheckIcon aria-hidden="true" />}
                    layout="compact"
                    title={m.diagnostics_problems_empty()}
                />
            ) : (
                <>
                    <SettingsCard>
                        <ul
                            aria-label={m.diagnostics_problems_title()}
                            className="divide-y divide-border">
                            {items.map(problem => (
                                <li key={problem.id} className="px-4 py-3">
                                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                                        <span className="text-sm font-medium">
                                            {sourceLabel(problem.source)}
                                        </span>
                                        <span className="text-xs text-muted-foreground">
                                            {formatDateTime(problem.occurredAt, timeZone, locale)}
                                        </span>
                                    </span>
                                    <span className="mt-0.5 block text-sm">{problem.message}</span>
                                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                                        <code className="text-xs text-muted-foreground">
                                            {problem.code}
                                        </code>
                                        <ProblemLink problem={problem} />
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </SettingsCard>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                        <p role="status" className="text-sm text-muted-foreground">
                            {m.diagnostics_problems_shown_message({ count: items.length })}
                        </p>
                        {problems.hasNextPage ? (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={problems.isFetchingNextPage}
                                onClick={() => void problems.fetchNextPage()}>
                                {problems.isFetchingNextPage
                                    ? m.common_loading()
                                    : m.diagnostics_problems_load_older()}
                            </Button>
                        ) : null}
                    </div>
                    {pageError !== null ? (
                        <p role="alert" className="mt-2 text-sm text-destructive-foreground">
                            {formatApiError(pageError)}
                        </p>
                    ) : null}
                </>
            )}
        </SettingsSection>
    )
}

function ReportSection() {
    const [open, setOpen] = useState(false)
    const report = useQuery({
        queryKey: ['diagnostics', 'report'],
        queryFn: api.getDiagnosticReport,
        enabled: open,
        staleTime: 0,
        gcTime: 0,
    })

    function download() {
        if (!report.data) return
        const blob = new Blob([report.data], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `postdot-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`
        document.body.append(link)
        link.click()
        link.remove()
        URL.revokeObjectURL(url)
    }

    return (
        <SettingsSection
            id="diagnostics-report"
            title={m.diagnostics_report_title()}
            info={m.diagnostics_report_description()}
            action={
                <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                    {m.diagnostics_report_preview()}
                </Button>
            }>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent size="form">
                    <DialogHeader>
                        <DialogTitle>{m.diagnostics_report_title()}</DialogTitle>
                        <DialogDescription>{m.diagnostics_report_review()}</DialogDescription>
                    </DialogHeader>
                    {report.isPending ? (
                        <p className="text-sm text-muted-foreground">
                            {m.diagnostics_report_building()}
                        </p>
                    ) : report.isError ? (
                        <p role="alert" className="text-sm text-destructive-foreground">
                            {formatApiError(report.error)}
                        </p>
                    ) : (
                        <pre
                            aria-label={m.diagnostics_report_title()}
                            className="max-h-[60vh] overflow-auto rounded-md border border-border bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
                            {report.data}
                        </pre>
                    )}
                    <p className="text-xs text-muted-foreground">
                        {m.diagnostics_report_agent_description()}
                    </p>
                    <DialogFooter>
                        <CopyButton
                            disabled={!report.data}
                            text={report.data ?? ''}
                            variant="outline"
                        />
                        <CopyButton
                            copiedLabel={m.diagnostics_report_agent_copied()}
                            disabled={!report.data}
                            label={m.diagnostics_report_agent()}
                            text={report.data ? buildAgentReportPrompt(report.data) : ''}
                            variant="outline"
                        />
                        <Button type="button" disabled={!report.data} onClick={download}>
                            <DownloadMinimalisticIcon aria-hidden="true" />
                            {m.diagnostics_report_download()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </SettingsSection>
    )
}
