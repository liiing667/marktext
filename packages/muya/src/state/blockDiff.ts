import type { JSONOpList } from 'ot-json1';
import * as json1 from 'ot-json1';
import { asDoc } from '.';
import type { TState } from './types';
import { deepClone } from '../utils';

// A single source-mode edit translated into one invertible engine operation.
// Keeping one entry per changed region lets the host preserve granular undo
// boundaries instead of collapsing an entire source-mode session into one step.
export interface IBlockChange {
    // Forward operation against the pre-source-state block array.
    op: JSONOpList;
    // Index of the first top-level block the change touches, in the document
    // the operation applies to. Undo restores the caret near this region.
    blockIndex: number;
}

// Cap the match work for pathological inputs (many duplicate block keys).
// Exceeding it falls back to a single whole-document region, which stays
// correct and undoable but coarser, keeping a mode switch on a huge document
// inside the host's latency budget instead of quadratic time/memory.
const MAX_MATCH_NODES = 200_000;

type EditAction =
    | { kind: 'keep'; prev: number; next: number }
    | { kind: 'insert'; next: number }
    | { kind: 'remove'; prev: number }

function blockKey(block: TState): string {
    // Structural identity covers the block type and its editable payload.
    // Unchanged blocks round-trip byte-for-byte, so equality means "untouched".
    return JSON.stringify(block);
}

// Longest-common-subsequence over the two block arrays. A full O(n*m) matrix
// would be prohibitive on the 10k-block documents the host must switch within
// 600ms, so matches are indexed by block key and the increasing-subsequence
// tails are kept in sparse arrays. The common case (a few edited regions) runs
// near O(n log n); duplicate-heavy inputs are bounded by MAX_MATCH_NODES.
function diffBlockSequence(prev: readonly TState[], next: readonly TState[]): EditAction[] {
    const prevLen = prev.length;
    const nextLen = next.length;
    // Map each block key to the prev indices carrying it. Duplicate keys are
    // walked in reverse so increasing-match selection still prefers order.
    const prevIndicesByKey = new Map<string, number[]>();
    for (let i = 0; i < prevLen; i += 1) {
        const key = blockKey(prev[i]);
        const list = prevIndicesByKey.get(key);
        if (list)
            list.push(i);
        else
            prevIndicesByKey.set(key, [i]);
    }

    // Patience-style LCS over matched pairs. `tails[length]` stores the smallest
    // ending prev index of an increasing match chain of that length; each node
    // back-links the node that preceded it so the chain can be reconstructed.
    interface IMatchNode {
        prev: number;
        next: number;
        link: number;
    }
    const tails: number[] = [];
    const tailNode: number[] = [];
    const nodes: IMatchNode[] = [];

    for (let j = 0; j < nextLen; j += 1) {
        const candidates = prevIndicesByKey.get(blockKey(next[j]));
        if (!candidates)
            continue;
        for (let k = candidates.length - 1; k >= 0; k -= 1) {
            const prevIndex = candidates[k];
            let low = 0;
            let high = tails.length;
            while (low < high) {
                const mid = (low + high) >> 1;
                if (tails[mid] < prevIndex)
                    low = mid + 1;
                else
                    high = mid;
            }
            const nodeIndex = nodes.length;
            const link = low > 0 ? tailNode[low - 1] : -1;
            nodes.push({ prev: prevIndex, next: j, link });
            // Pathological duplicate-heavy documents can enumerate far more
            // matches than blocks; bail out and let the caller treat the whole
            // document as one region before this grows without bound.
            if (nodes.length > MAX_MATCH_NODES)
                return wholeDocumentActions(prevLen, nextLen);
            if (low === tails.length) {
                tails.push(prevIndex);
                tailNode.push(nodeIndex);
            }
            else if (prevIndex < tails[low]) {
                tails[low] = prevIndex;
                tailNode[low] = nodeIndex;
            }
        }
    }

    // Reconstruct the chosen matching pairs in document order.
    const matched: Array<{ prev: number; next: number }> = [];
    if (tailNode.length > 0) {
        let nodeIndex = tailNode[tailNode.length - 1];
        while (nodeIndex !== -1) {
            const node = nodes[nodeIndex];
            matched.push({ prev: node.prev, next: node.next });
            nodeIndex = node.link;
        }
    }
    matched.reverse();

    const actions: EditAction[] = [];
    let prevCursor = 0;
    let nextCursor = 0;
    for (const pair of matched) {
        while (prevCursor < pair.prev) {
            actions.push({ kind: 'remove', prev: prevCursor });
            prevCursor += 1;
        }
        while (nextCursor < pair.next) {
            actions.push({ kind: 'insert', next: nextCursor });
            nextCursor += 1;
        }
        actions.push({ kind: 'keep', prev: pair.prev, next: pair.next });
        prevCursor = pair.prev + 1;
        nextCursor = pair.next + 1;
    }
    while (prevCursor < prevLen) {
        actions.push({ kind: 'remove', prev: prevCursor });
        prevCursor += 1;
    }
    while (nextCursor < nextLen) {
        actions.push({ kind: 'insert', next: nextCursor });
        nextCursor += 1;
    }

    return actions;
}

// Fallback edit script: remove every prev block, then insert every next block.
// Grouping collapses it into a single, still fully invertible region.
function wholeDocumentActions(prevLen: number, nextLen: number): EditAction[] {
    const actions: EditAction[] = [];
    for (let i = 0; i < prevLen; i += 1)
        actions.push({ kind: 'remove', prev: i });
    for (let j = 0; j < nextLen; j += 1)
        actions.push({ kind: 'insert', next: j });
    return actions;
}

// Compose the component ops of one contiguous changed region into one op.
// Regions are separated by unchanged blocks, which is what gives each source
// edit its own undo entry.
function composeRegion(ops: JSONOpList[]): JSONOpList {
    let composed: ReturnType<typeof json1.insertOp> = null;
    for (const op of ops)
        composed = json1.type.compose(composed, op);
    return composed as unknown as JSONOpList;
}

interface IChangeRegion {
    // Insertion index in the document current at the region's start.
    anchor: number;
    // Blocks removed at the anchor (possibly empty).
    removed: TState[];
    // Blocks inserted at the anchor (possibly empty).
    inserted: TState[];
}

// Group consecutive non-keep actions. Each group is isolated by at least one
// unchanged block, so applying a region never shifts another region's anchor.
function groupRegions(actions: EditAction[], prev: readonly TState[], next: readonly TState[]): IChangeRegion[] {
    const regions: IChangeRegion[] = [];
    let current: IChangeRegion | null = null;
    // Number of already-consumed prev blocks; equals the anchor of the next
    // non-keep action within the document as it stands before this region.
    let consumedPrev = 0;
    // Net size change applied by earlier regions. A region's anchor lives in
    // the evolving document, so earlier inserts/removes shift it.
    let liveOffset = 0;

    for (const action of actions) {
        if (action.kind === 'keep') {
            current = null;
            consumedPrev = action.prev + 1;
            continue;
        }
        if (current === null) {
            current = { anchor: consumedPrev + liveOffset, removed: [], inserted: [] };
            regions.push(current);
        }
        if (action.kind === 'remove') {
            current.removed.push(prev[action.prev]);
            consumedPrev += 1;
            liveOffset -= 1;
        }
        else {
            current.inserted.push(next[action.next]);
            liveOffset += 1;
        }
    }
    return regions;
}

// A region is applied as removals followed by one multi-element insertion.
// Removing first keeps every subsequent index valid; the single insertion then
// restores the new run atomically.
function buildRegionOp(region: IChangeRegion): JSONOpList {
    const ops: JSONOpList[] = [];
    for (let offset = region.removed.length - 1; offset >= 0; offset -= 1)
        ops.push(json1.removeOp([region.anchor + offset])!);

    // Insert in reverse so every element lands at the same anchor and the
    // final order matches the source document.
    for (let offset = region.inserted.length - 1; offset >= 0; offset -= 1)
        ops.push(json1.insertOp([region.anchor], asDoc(deepClone(region.inserted[offset])))!);
    return composeRegion(ops);
}

/**
 * Split a source-mode document replacement into per-region invertible ops.
 * Returns an empty array when the documents are structurally identical.
 *
 * Each returned op applies against the document produced by applying the
 * previous entries, so the host can replay them in order while recording one
 * history boundary per region.
 */
export function diffBlockStates(
    prev: readonly TState[],
    next: readonly TState[],
): IBlockChange[] {
    // Cheap structural equality fast path: an unchanged source session records
    // nothing and skips all diffing.
    if (prev.length === next.length && prev.every((block, index) => blockKey(block) === blockKey(next[index])))
        return [];

    const actions = diffBlockSequence(prev, next);
    return groupRegions(actions, prev, next).map(region => ({
        op: buildRegionOp(region),
        blockIndex: region.anchor,
    }));
}
