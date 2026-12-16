import { describe, expect, it } from 'bun:test'

import type { Project } from '@postdot/client'

import { approvalBadgeText, currentProject, serverHostLabel } from './tabs-logic'

const project = (id: string, name: string): Project => ({ id, name }) as unknown as Project

describe('serverHostLabel', () => {
    it('strips the protocol and a trailing slash', () => {
        expect(serverHostLabel('https://postdot.example.com')).toBe('postdot.example.com')
        expect(serverHostLabel('http://192.168.1.20:3000/')).toBe('192.168.1.20:3000')
    })
})

describe('currentProject', () => {
    const projects = [project('a', 'Alpha'), project('b', 'Beta')]

    it('finds the active project by id', () => {
        expect(currentProject(projects, 'b')?.name).toBe('Beta')
    })

    it('returns null without an id or on a stale id', () => {
        expect(currentProject(projects, null)).toBeNull()
        expect(currentProject(projects, 'missing')).toBeNull()
        expect(currentProject([], 'a')).toBeNull()
    })
})

describe('approvalBadgeText', () => {
    it('hides the badge at zero and shows small counts', () => {
        expect(approvalBadgeText(0)).toBeUndefined()
        expect(approvalBadgeText(1)).toBe('1')
        expect(approvalBadgeText(42)).toBe('42')
    })

    it('caps large counts', () => {
        expect(approvalBadgeText(99)).toBe('99')
        expect(approvalBadgeText(240)).toBe('99+')
    })

    it('uses the locale numerals', () => {
        expect(approvalBadgeText(2, 'fa')).toBe('۲')
        expect(approvalBadgeText(240, 'fa')).toBe('۹۹+')
    })
})
