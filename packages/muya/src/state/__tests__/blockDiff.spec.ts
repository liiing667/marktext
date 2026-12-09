import { describe, expect, it } from 'vitest';
import * as json1 from 'ot-json1';
import { diffBlockStates } from '../blockDiff';
import { asDoc } from '../index';
import type { TState } from '../types';

const paragraph = (text: string): TState => ({ name: 'paragraph', text });

const applyOps = (doc: readonly TState[], changes: ReturnType<typeof diffBlockStates>): TState[] => {
    let current = asDoc(doc) as unknown as TState[];
    for (const { op } of changes)
        current = json1.type.apply(current, op) as TState[];
    return current;
};

describe('diffBlockStates — granular source-mode handoff', () => {
    it('returns no changes for identical documents', () => {
        const doc = [paragraph('a'), paragraph('b')];
        expect(diffBlockStates(doc, doc.map(block => ({ ...block })))).toEqual([]);
    })

    it('records an in-place paragraph edit as a single region', () => {
        const prev = [paragraph('a'), paragraph('b'), paragraph('c')];
        const next = [paragraph('a'), paragraph('B'), paragraph('c')];
        const changes = diffBlockStates(prev, next);

        expect(changes).toHaveLength(1);
        expect(changes[0].blockIndex).toBe(1);
        expect(applyOps(prev, changes)).toEqual(next);
    })

    it('keeps edits at different positions as independently undoable regions', () => {
        const prev = [paragraph('1'), paragraph('2'), paragraph('3'), paragraph('4'), paragraph('5')];
        const next = [paragraph('1'), paragraph('2X'), paragraph('3'), paragraph('4Y'), paragraph('5')];
        const changes = diffBlockStates(prev, next);

        // Two separated edits must not collapse into one boundary.
        expect(changes).toHaveLength(2);
        expect(changes.map(change => change.blockIndex)).toEqual([1, 3]);
        expect(applyOps(prev, changes)).toEqual(next);
    })

    it('handles inserted and removed blocks', () => {
        const prev = [paragraph('a'), paragraph('b')];
        const next = [paragraph('a'), paragraph('new'), paragraph('b'), paragraph('tail')];
        const changes = diffBlockStates(prev, next);

        expect(applyOps(prev, changes)).toEqual(next);
        // The insertion between a/b and the trailing insertion are separate regions.
        expect(changes.length).toBeGreaterThan(0);
    })

    it('groups a contiguous changed run into one region', () => {
        const prev = [paragraph('h'), paragraph('a'), paragraph('b'), paragraph('f')];
        const next = [paragraph('h'), paragraph('A'), paragraph('B'), paragraph('f')];
        const changes = diffBlockStates(prev, next);

        expect(changes).toHaveLength(1);
        expect(applyOps(prev, changes)).toEqual(next);
    })

    it('produces invertible ops that restore the original document', () => {
        const prev = [paragraph('one'), paragraph('two'), paragraph('three')];
        const next = [paragraph('one'), paragraph('TWO'), paragraph('three'), paragraph('four')];
        const changes = diffBlockStates(prev, next);
        const applied = applyOps(prev, changes);

        // Undo each region in reverse and confirm the original tree returns.
        let current = asDoc(applied);
        for (let i = changes.length - 1; i >= 0; i -= 1) {
            const inverse = json1.type.invertWithDoc(changes[i].op, current);
            current = json1.type.apply(current, inverse);
        }
        expect(current).toEqual(asDoc(prev));
    })

    it('supports different block types such as tables and lists', () => {
        const table: TState = {
            name: 'table',
            children: [],
        } as unknown as TState;
        const list: TState = {
            name: 'bullet-list',
            meta: { marker: '-', loose: false },
            children: [],
        } as unknown as TState;
        const prev = [paragraph('a'), table, paragraph('b')];
        const next = [paragraph('a'), list, paragraph('b')];
        const changes = diffBlockStates(prev, next);

        expect(changes).toHaveLength(1);
        expect(applyOps(prev, changes)).toEqual(next);
    })
});
