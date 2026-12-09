// Tracks an open IME composition inside a CodeMirror (or any) input field.
//
// Toggling editor modes or switching tabs unmounts the input while a CJK
// composition may still be open. The browser then drops the uncommitted
// candidate text, so the characters the user already confirmed visually are
// lost and the next keystroke after the switch can duplicate the word. The
// tracker lets the host finalize the composition before reading the document
// snapshot or detaching the editor.
export interface CompositionTracker {
    readonly active: boolean
    handleCompositionStart: () => void
    handleCompositionEnd: () => void
    // Finalize a pending composition on the supplied input element. Blurring
    // the field makes the browser commit the candidate before unmount.
    commit: (input: HTMLTextAreaElement | HTMLInputElement | null | undefined) => void
}

export function createCompositionTracker(): CompositionTracker {
    let compositionActive = false

    return {
        get active() {
            return compositionActive
        },
        handleCompositionStart() {
            compositionActive = true
        },
        handleCompositionEnd() {
            compositionActive = false
        },
        commit(input) {
            if (!compositionActive || !input)
                return
            input.blur()
            compositionActive = false
        },
    }
}
