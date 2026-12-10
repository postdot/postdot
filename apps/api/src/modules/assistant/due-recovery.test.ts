import { describe, expect, test } from 'bun:test'

import { assistantDueMaxAttempts, decideSettledDueRun, decideStaleDueRun } from './due-recovery'

describe('scheduled due run recovery decisions', () => {
    test('resumes a claim that never admitted a turn, within the attempt budget', () => {
        for (let attempts = 1; attempts < assistantDueMaxAttempts; attempts++) {
            expect(
                decideStaleDueRun({
                    state: 'claiming',
                    attempts,
                    submitStartedAt: null,
                    stillDue: true,
                })
            ).toEqual({ kind: 'resume' })
        }
    })

    test('never resumes a run that admitted a turn, even before a site action', () => {
        expect(
            decideStaleDueRun({
                state: 'running',
                attempts: 1,
                submitStartedAt: null,
                stillDue: true,
            })
        ).toEqual({ kind: 'needs_attention', reason: 'run_interrupted' })
    })

    test('a recorded site action always means a person checks the destination', () => {
        expect(
            decideStaleDueRun({
                state: 'running',
                attempts: 1,
                submitStartedAt: 1_800_000_000_000,
                stillDue: true,
            })
        ).toEqual({ kind: 'needs_attention', reason: 'submit_uncertain' })
        // A claim cannot have reached the site, but a marker says otherwise: trust the marker.
        expect(
            decideStaleDueRun({
                state: 'claiming',
                attempts: 1,
                submitStartedAt: 1_800_000_000_000,
                stillDue: true,
            })
        ).toEqual({ kind: 'needs_attention', reason: 'submit_uncertain' })
    })

    test('stops retrying a claim after the attempt budget', () => {
        expect(
            decideStaleDueRun({
                state: 'claiming',
                attempts: assistantDueMaxAttempts,
                submitStartedAt: null,
                stillDue: true,
            })
        ).toEqual({ kind: 'needs_attention', reason: 'attempts_exhausted' })
        expect(
            decideStaleDueRun({
                state: 'claiming',
                attempts: assistantDueMaxAttempts,
                submitStartedAt: null,
                stillDue: true,
                maxAttempts: 10,
            })
        ).toEqual({ kind: 'resume' })
    })

    test('a publication that left the schedule needs no recovery dispatch', () => {
        expect(
            decideStaleDueRun({
                state: 'running',
                attempts: 1,
                submitStartedAt: 1_800_000_000_000,
                stillDue: false,
            })
        ).toEqual({ kind: 'completed' })
    })

    test('a settled turn is completed, needs attention, or failed for a person to retry', () => {
        expect(
            decideSettledDueRun({ active: false, submitStartedAt: null, status: 'done' })
        ).toEqual({ kind: 'completed' })
        expect(
            decideSettledDueRun({
                active: true,
                submitStartedAt: 1_800_000_000_000,
                status: 'unanswered',
            })
        ).toEqual({ kind: 'needs_attention', reason: 'submit_uncertain' })
        expect(
            decideSettledDueRun({ active: true, submitStartedAt: null, status: 'done' })
        ).toEqual({ kind: 'failed', reason: 'not_published' })
        expect(
            decideSettledDueRun({ active: true, submitStartedAt: null, status: 'unanswered' })
        ).toEqual({ kind: 'failed', reason: 'stopped' })
        // A signed-out project browser stopped the run before any site action,
        // so it needs a person to sign in again, not a retry that clicks login.
        expect(
            decideSettledDueRun({
                active: true,
                submitStartedAt: null,
                status: 'done',
                browserSignedOut: true,
            })
        ).toEqual({ kind: 'needs_attention', reason: 'browser_signed_out' })
        expect(
            decideSettledDueRun({
                active: true,
                submitStartedAt: 1_800_000_000_000,
                status: 'done',
                browserSignedOut: true,
            })
        ).toEqual({ kind: 'needs_attention', reason: 'submit_uncertain' })
    })
})
