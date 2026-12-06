import { DomainInvariantError } from '@postdot/core'
import type { AccessStore, InstallationProblemsStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import type { DiagnosticsChecksService } from './checks'
import type { DiagnosticsReportService } from './report'

export const diagnosticCheckStatusSchema = Type.Union([
    Type.Literal('ok'),
    Type.Literal('warning'),
    Type.Literal('failed'),
    Type.Literal('skipped'),
])

export const diagnosticCheckResultSchema = Type.Object({
    id: Type.String(),
    status: diagnosticCheckStatusSchema,
    summary: Type.String(),
    detail: Type.Optional(Type.String()),
    target: Type.Optional(Type.String()),
})

export const diagnosticChecksResponseSchema = Type.Object({
    checkedAt: Type.Integer(),
    checks: Type.Array(diagnosticCheckResultSchema),
})

export const installationProblemSourceSchema = Type.Union([
    Type.Literal('publication'),
    Type.Literal('webhook'),
    Type.Literal('email'),
    Type.Literal('worker'),
    Type.Literal('media'),
    Type.Literal('sign_in'),
    Type.Literal('storage'),
    Type.Literal('request'),
])

export const installationProblemSchema = Type.Object({
    id: Type.String(),
    occurredAt: Type.Integer(),
    source: installationProblemSourceSchema,
    code: Type.String(),
    message: Type.String(),
    projectId: Type.Union([Type.String(), Type.Null()]),
    subjectType: Type.Union([Type.String(), Type.Null()]),
    subjectId: Type.Union([Type.String(), Type.Null()]),
})

export const diagnosticProblemsQuerySchema = Type.Object({
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    before: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
})

export const diagnosticProblemsResponseSchema = Type.Object({
    items: Type.Array(installationProblemSchema),
    nextCursor: Type.Union([Type.String(), Type.Null()]),
})

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

export interface DiagnosticsRoutesServices {
    readonly checks: DiagnosticsChecksService
    readonly installationProblems: InstallationProblemsStore
    readonly report: DiagnosticsReportService
}

export function registerDiagnosticsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    services: DiagnosticsRoutesServices
) {
    return app
        .post(
            '/api/diagnostics/checks',
            {
                auth: true,
                response: {
                    200: diagnosticChecksResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'runDiagnosticChecks',
                    summary: 'Run live diagnostic checks for the installation',
                    tags: ['System'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const result = await services.checks.runChecks()
                return {
                    checkedAt: result.checkedAt,
                    checks: result.checks.map(check => ({
                        id: check.id,
                        status: check.status,
                        summary: check.summary,
                        ...(check.detail === undefined ? {} : { detail: check.detail }),
                        ...(check.target === undefined ? {} : { target: check.target }),
                    })),
                }
            }
        )
        .get(
            '/api/diagnostics/problems',
            {
                auth: true,
                query: diagnosticProblemsQuerySchema,
                response: {
                    200: diagnosticProblemsResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'listDiagnosticProblems',
                    summary: 'List recent installation problems',
                    tags: ['System'],
                },
            },
            async ({ user, query, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                try {
                    const page = await services.installationProblems.list({
                        limit: query.limit,
                        before: query.before,
                    })
                    return {
                        items: page.items.map(item => ({ ...item })),
                        nextCursor: page.nextCursor,
                    }
                } catch (error) {
                    if (error instanceof DomainInvariantError) {
                        return status(400, {
                            error: { code: 'invalid_input', message: error.message },
                        })
                    }
                    throw error
                }
            }
        )
        .get(
            '/api/diagnostics/report',
            {
                auth: true,
                response: {
                    200: Type.String(),
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getDiagnosticsReport',
                    summary: 'Download a shareable plain-text diagnostics report',
                    tags: ['System'],
                },
            },
            async ({ user, set, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const report = await services.report.buildReport()
                set.headers['content-type'] = 'text/plain; charset=utf-8'
                set.headers['content-disposition'] = `attachment; filename="${report.filename}"`
                return report.text
            }
        )
}
