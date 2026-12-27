/**
 * The detail section as data: the facts a page shows about the running executor.
 *
 * Declared apart from `detail.d.ts` for the same reason the implementation is: the page imports
 * react, so anything declared beside the JSX can only be type-checked in a react environment.
 */
import type { PluginDetailProps } from '../adapter/dsh/types.js';
import type { RuntimeSnapshot } from '../settings/runtime-contract.js';
import type { Translator } from './locales.js';
/** One labelled fact of the status card. */
export interface StatusFact {
    readonly label: string;
    readonly value: string;
}
/** The status card content, derived from a snapshot alone. */
export interface StatusView {
    readonly summary: string;
    readonly facts: readonly StatusFact[];
    readonly note: string;
}
/**
 * Map a runtime snapshot onto the facts an operator can verify.
 * @param snapshot - the Host answer, or undefined before the first one.
 * @param t - the row's locale.
 * @returns the fact list and the footnote.
 */
export declare function statusView(snapshot: RuntimeSnapshot | undefined, t: Translator): StatusView;
/** Translate the host's invariant plan lines, keeping any line this page cannot parse. */
export declare function planLine(line: string, t: Translator): string;
/** Whether this subject has a status section at all. */
export declare function hasStatus(subject: PluginDetailProps['subject']): boolean;
