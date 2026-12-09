import { describe, expect, it } from 'vitest';
import * as json1 from 'ot-json1';
import { classifyInputKind, HISTORY_MAX_STACK } from '../index';

// The default history capacity must hold a long editing session (the host
// requirement is at least 1000 confirmed edits). Pin the option the engine
// constructs History with so a future regression cannot silently truncate it.
describe('History capacity and external source changes', () => {
    it('keeps the input classification contract the editor relies on', () => {
        expect(classifyInputKind('insertText')).toBe('insert');
        expect(classifyInputKind('deleteContentBackward')).toBe('delete');
        expect(classifyInputKind('formatBold')).toBeNull();
    });

    it('exposes at least 1000 undo steps for long editing sessions', () => {
        expect(HISTORY_MAX_STACK).toBeGreaterThanOrEqual(1000);
    });

    it('builds independent inverse ops for consecutive external regions', () => {
        // Model the top-level block array the engine edits. Each external
        // region is a separate replacement; inverting against the document as
        // it stood right before that region must restore it independently.
        type Doc = Array<{ name: string; text: string }>;
        const initial: Doc = [
            { name: 'paragraph', text: 'a' },
            { name: 'paragraph', text: 'b' },
            { name: 'paragraph', text: 'c' },
        ];

        // Region 1: replace block 1 (b -> B).
        const op1 = json1.replaceOp([1], initial[1], { name: 'paragraph', text: 'B' })!;
        const after1 = json1.type.apply(initial as never, op1) as Doc;
        const inverse1 = json1.type.invertWithDoc(op1, initial as never);

        // Region 2: replace block 2 (c -> C) against the document after region 1.
        const op2 = json1.replaceOp([2], after1[2], { name: 'paragraph', text: 'C' })!;
        const after2 = json1.type.apply(after1 as never, op2) as Doc;
        const inverse2 = json1.type.invertWithDoc(op2, after1 as never);

        expect(after2.map(block => block.text)).toEqual(['a', 'B', 'C']);

        // Undo region 2 first (LIFO), then region 1, recovering the original.
        let rolledBack = json1.type.apply(after2 as never, inverse2) as Doc;
        expect(rolledBack.map(block => block.text)).toEqual(['a', 'B', 'b']);
        rolledBack = json1.type.apply(rolledBack as never, inverse1) as Doc;
        expect(rolledBack.map(block => block.text)).toEqual(['a', 'b', 'c']);
    });
});
