/**
 * The detail-page status section: the one card a row's or the bundle's page gets.
 *
 * It reports only what the Host actually answered. The runtime snapshot exists
 * today; per-row tool-suppression facts do not, so a row without runtime facts
 * renders nothing instead of inventing a green status. A disabled bundle or row
 * renders nothing at all, matching the proposal in issue #462.
 *
 * The facts themselves are declared in `detail-view.d.ts`, next to the module that
 * computes them without importing react.
 */
import type { PluginDetailProps } from '../adapter/dsh/types.js';
import type { RuntimeRemote } from '../settings/runtime-contract.js';
import type { Translator } from './locales.js';
/** The host installer surface this page uses (a subset of `pluginManager`). */
export interface PluginInstaller {
    listPlugins(): Promise<unknown>;
    /** The host requires the options object as a second argument, even when empty. */
    installBundle(spec: string, options?: Record<string, unknown>): Promise<unknown>;
    /** Optional: resolve the spec first, so the preview can name the version. */
    inspect?(spec: string): Promise<unknown>;
}
/**
 * The `plugins.detail.section` contribution.
 * @param props - the page subject, its translator and the runtime remote.
 * @returns the section, or null on a page it has nothing for.
 */
export declare function DiagnosticsSection(props: PluginDetailProps & {
    t: Translator;
    api: RuntimeRemote;
    plugins?: PluginInstaller;
}): import("react/jsx-runtime").JSX.Element | null;
