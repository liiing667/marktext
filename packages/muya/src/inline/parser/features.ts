import type { IInlineFeatures } from './types';

const DEFAULT_FEATURES: Readonly<IInlineFeatures> = {
    cjkEmphasis: true,
    superSubScript: true,
    footnote: false,
    texMathDollars: true,
    texMathGfm: false,
    texMathSingleBackslash: false,
    texMathDoubleBackslash: false,
    highlightSyntax: false,
    inlineDiff: false,
};

const FEATURE_KEYS = Object.keys(DEFAULT_FEATURES) as (keyof IInlineFeatures)[];

// The lexer resolves features for every inline frame of every block; the
// boolean combinations are few, so share one immutable object per combination.
const resolvedCache = new Map<number, IInlineFeatures>();

export function resolveInlineFeatures(options: Partial<IInlineFeatures> = {}): IInlineFeatures {
    let mask = 0;
    for (let i = 0; i < FEATURE_KEYS.length; i++) {
        const key = FEATURE_KEYS[i];
        const value = key in options ? options[key] : DEFAULT_FEATURES[key];
        if (value)
            mask |= 1 << i;
    }
    let resolved = resolvedCache.get(mask);
    if (!resolved) {
        resolved = { ...DEFAULT_FEATURES };
        for (let i = 0; i < FEATURE_KEYS.length; i++)
            resolved[FEATURE_KEYS[i]] = Boolean(mask & (1 << i));
        resolvedCache.set(mask, resolved);
    }
    return resolved;
}
