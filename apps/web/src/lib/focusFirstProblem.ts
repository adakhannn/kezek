/**
 * After a save the form refused: the keyboard goes to the first field to fix, out of its folded part if it is in one. On a phone that field
 * is often far above the button. Call it after setting the errors: they are on the page by the next frame.
 */
export function focusFirstProblem(form: HTMLElement | null): void {
    requestAnimationFrame(() => {
        const field = form?.querySelector<HTMLElement>('[aria-invalid="true"], input:invalid, [data-problem="true"]');
        const folded = field?.closest('details');
        if (folded) folded.open = true;
        field?.focus();
    });
}
