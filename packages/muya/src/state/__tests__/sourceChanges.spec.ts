// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';

// Source-mode handoff must preserve granular, ordered undo boundaries across
// the mode switch instead of collapsing the whole session into one step.

const hosts: HTMLElement[] = [];
beforeEach(() => {
    window.MUYA_VERSION = 'test';
})
afterEach(() => {
    while (hosts.length)
        hosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
})

function boot(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    hosts.push(muya.domNode);
    return muya;
}

// Block content comparison that ignores inter-block blank-line rendering.
const lines = (muya: Muya) => muya.getMarkdown().split('\n').filter(line => line.length > 0);

describe('Muya.applySourceChanges — granular cross-mode undo', () => {
    it('returns 0 and records nothing when the source text is unchanged', () => {
        const muya = boot('one\ntwo\nthree\n');
        const before = muya.getHistory();

        expect(muya.applySourceChanges(muya.getMarkdown())).toBe(0);
        expect(muya.getHistory()).toEqual(before);
    })

    it('records one undo step per independently edited region', () => {
        const muya = boot('one\ntwo\nthree\nfour\nfive\n');
        const initialUndo = muya.getHistory().stack.undo.length;

        const count = muya.applySourceChanges('one\nTWO\nthree\nFOUR\nfive\n');
        expect(count).toBe(2);

        const history = muya.getHistory();
        expect(history.stack.undo.length - initialUndo).toBe(2);
        expect(lines(muya)).toContain('TWO');
        expect(lines(muya)).toContain('FOUR');

        // First undo reverts only the most recent region (FOUR), leaving TWO.
        muya.undo();
        const afterFirstUndo = lines(muya);
        expect(afterFirstUndo).toContain('TWO');
        expect(afterFirstUndo).not.toContain('FOUR');

        // Second undo reverts the remaining region, returning to the original.
        muya.undo();
        expect(lines(muya)).toEqual(['one', 'two', 'three', 'four', 'five']);
    })

    it('redo replays the source edits back in order', () => {
        const muya = boot('alpha\nbeta\ngamma\n');
        muya.applySourceChanges('alpha\nBETA\ngamma\n');
        muya.undo();
        expect(lines(muya)).toEqual(['alpha', 'beta', 'gamma']);

        muya.redo();
        expect(lines(muya)).toEqual(['alpha', 'BETA', 'gamma']);
    })

    it('keeps inserted and removed blocks as invertible changes', () => {
        const muya = boot('a\nb\n');
        muya.applySourceChanges('a\ninserted\nb\n');
        expect(lines(muya)).toEqual(['a', 'inserted', 'b']);

        muya.undo();
        expect(lines(muya)).toEqual(['a', 'b']);
        muya.redo();
        expect(lines(muya)).toEqual(['a', 'inserted', 'b']);
    })
});
