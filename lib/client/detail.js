import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { useRuntime } from './runtime.js';
import { PLAN_KEYS } from './locales.js';
/** The companion plugin this page can install; the only spec it is allowed to pass. */
const PWSH7 = 'dsh-win-pwsh7';
/**
 * Whether a plugin row names OUR bundle.
 *
 * `includes(PWSH7)` reported a fork as installed: `pkg-dsh-win-pwsh7-old`, `obs-dsh-win-pwsh7`,
 * or this id with any suffix all matched, so the panel could claim the companion was present
 * while the operator had a different build mounted. Match on component boundaries instead:
 * the id itself, an id@version, or the id as one path segment.
 * @param value - an entryId, moduleName or patchId from a plugin row.
 * @returns true only when the value denotes this exact package.
 */
export const namesBundle = (value) => namesPackage(value, PWSH7);

import { namesPackage } from './row-schema.js';
import { hasStatus, planLine, statusView } from './detail-view.js';
/**
 * The `plugins.detail.section` contribution.
 * @param props - the page subject, its translator and the runtime remote.
 * @returns the section, or null on a page it has nothing for.
 */
export function DiagnosticsSection(props) {
    const { subject, t, api, plugins } = props;
    if (!hasStatus(subject))
        return null;
    const enabled = subject.kind === 'bundle' ? subject.pkg.enabled : subject.kind === 'row' ? subject.row.enabled : false;
    if (!enabled)
        return null;
    return _jsx(RuntimeStatus, { api: api, t: t, plugins: plugins });
}
function RuntimeStatus({ api, t, plugins }) {
    const runtime = useRuntime(api);
    const view = statusView(runtime.snapshot, t);
    const [install, setInstall] = useState('idle');
    const [pwshPlan, setPwshPlan] = useState({});
    const [elapsed, setElapsed] = useState(0);
    const [installError, setInstallError] = useState('');
    // installBundle blocks until the host applies it; a ticking line is the only honest
    // progress signal a page has, and it proves the action is not frozen.
    useEffect(() => {
        if (install !== 'running')
            return;
        setElapsed(0);
        const timer = setInterval(() => setElapsed(seconds => seconds + 1), 1000);
        return () => clearInterval(timer);
    }, [install]);
    const [workElapsed, setWorkElapsed] = useState(0);
    useEffect(() => {
        if (!runtime.busy)
            return;
        setWorkElapsed(0);
        const timer = setInterval(() => setWorkElapsed(seconds => seconds + 1), 1000);
        return () => clearInterval(timer);
    }, [runtime.busy]);
    const openPwshPlan = async () => {
        setInstall('planned');
        setPwshPlan({});
        if (plugins?.inspect === undefined)
            return;
        try {
            const answer = await plugins.inspect(PWSH7);
            setPwshPlan({ ...(typeof answer?.version === 'string' ? { version: answer.version } : {}),
                ...(answer?.status === 'accepted' || answer?.status === undefined ? {} : { reason: answer.reason ?? answer.status }) });
        }
        catch {
            setPwshPlan({ reason: t('pwsh7PlanUnknown') });
        }
    };
    // The companion plugin's own state: the host's plugin list is the only source.
    const [companion, setCompanion] = useState({ state: 'unknown' });
    useEffect(() => {
        if (plugins === undefined)
            return;
        let current = true;
        void plugins.listPlugins().then(result => {
            if (!current)
                return;
            const list = Array.isArray(result) ? result
                : Array.isArray(result?.value) ? result.value : undefined;
            // A plugin row carries entryId/moduleName/patchId, not a package `name`.
            const entry = list?.find(row => typeof row === 'object' && row !== null
                && ['entryId', 'moduleName', 'patchId'].some(key => typeof row[key] === 'string'
                    && namesBundle(row[key])));
            setCompanion(list === undefined ? { state: 'unknown' } : entry === undefined ? { state: 'absent' } : { state: 'present', version: entry.version });
        }).catch(() => { if (current)
            setCompanion({ state: 'unknown' }); });
        return () => { current = false; };
    }, [plugins]);
    const installPwsh7 = async () => {
        if (plugins === undefined)
            return;
        setInstall('running');
        try {
            const result = await plugins.installBundle(PWSH7, {});
            if (result?.application === 'failed' || result?.application === 'cancelled') {
                // Keep the host's own words: a generic refusal hides the only actionable detail.
                setInstallError(result.reason ?? result.error?.message ?? result.message ?? '');
                setInstall('failed');
                return;
            }
            setCompanion({ state: 'present' });
            setInstall('done');
        }
        catch (error) {
            setInstallError(error instanceof Error ? error.message : String(error));
            setInstall('failed');
        }
    };
    // A snapshot without `managed` is a snapshot from before the field existed, and an entry
    // without `owned` is one this host did not install; optional chaining on `snapshot` alone
    // left `.managed.some` reading `undefined` and took the whole panel down with it.
    const owned = Array.isArray(runtime.snapshot?.managed)
        && runtime.snapshot.managed.some(entry => entry?.owned === true);
    const win32 = runtime.snapshot?.platform === 'win32';
    // The packaged payload is the executor; a `<DSH_HOME>` copy is an optional extra
    // and only deserves a row when one exists, or when installing is the recovery.
    const managed = runtime.snapshot?.managed ?? [];
    const managedRow = managed.length > 0 || runtime.snapshot?.bash?.available !== true;
    return _jsx("section", { className: "ops-detail", "aria-label": t('runtime'), children: _jsxs("div", { className: "ops-status-card", children: [_jsxs("div", { className: "ops-detail-head", children: [_jsx("h3", { className: "ops-detail-title", children: t('runtimeTitle') }), runtime.at !== undefined && _jsxs("span", { className: "ops-detail-metric", children: [t('refreshedAt'), " ", runtime.at] }), _jsx("button", { type: "button", className: "ops-small ops-detail-action", disabled: runtime.busy, onClick: () => void runtime.refresh(), children: runtime.busy ? t('redetecting') : t('redetect') })] }), runtime.snapshot === undefined
                    ? _jsx("p", { className: "ops-note", role: "status", children: runtime.message === '' ? t('noRuntime') : runtime.message })
                    : _jsx(_Fragment, { children: _jsxs("div", { className: "ops-status-body", children: [_jsx("p", { className: "ops-status-lead", children: view.summary }), _jsxs("dl", { className: "ops-facts", children: [view.facts.map(fact => _jsxs("div", { children: [_jsx("dt", { children: fact.label }), _jsx("dd", { children: fact.value })] }, fact.label)), managedRow && _jsxs("div", { children: [_jsx("dt", { children: t('statusManaged') }), _jsx("dd", { children: managed.length === 0
                                                        ? _jsxs(_Fragment, { children: [t('statusNone'), win32 && _jsx("button", { type: "button", className: "ops-link ops-row-action", disabled: runtime.busy, onClick: () => void runtime.preview('install-bash'), children: t('installAction') })] })
                                                        : _jsxs(_Fragment, { children: [managed.map(entry => entry.version).join(', '), owned && _jsx("button", { type: "button", className: "ops-link ops-row-action", disabled: runtime.busy, onClick: () => void runtime.preview('remove-bash'), children: t('removeAction') })] }) })] }), _jsxs("div", { children: [_jsx("dt", { children: t('pwsh7Plugin') }), _jsx("dd", { children: companion.state === 'present'
                                                        ? `${t('pwsh7Present')}${(companion.version ?? runtime.snapshot?.companion) === undefined ? '' : `（${companion.version ?? runtime.snapshot?.companion}）`}`
                                                        : _jsxs(_Fragment, { children: [t('statusNone'), plugins !== undefined && _jsx("button", { type: "button", className: "ops-link ops-row-action", "aria-label": t('installPwsh7'), onClick: () => void openPwshPlan(), children: t('installAction') })] }) })] })] }), _jsx("p", { className: "ops-status-note", children: view.note })] }) }), install === 'planned' && _jsxs("div", { className: "ops-preview", role: "region", "aria-label": t('preview'), children: [_jsxs("ul", { children: [_jsx("li", { children: pwshPlan.version === undefined ? t('pwsh7PlanSource') : t('pwsh7PlanVersion', { version: pwshPlan.version }) }), _jsx("li", { children: t('pwsh7PlanRestart') })] }), pwshPlan.reason !== undefined && _jsx("p", { className: "ops-note", role: "status", children: pwshPlan.reason }), _jsxs("div", { className: "ops-actions", children: [_jsx("button", { type: "button", className: "ops-primary", disabled: runtime.busy, onClick: () => void installPwsh7(), children: t('execute') }), _jsx("button", { type: "button", className: "ops-text-button", onClick: () => setInstall('idle'), children: t('dismiss') })] })] }), install !== 'idle' && install !== 'planned' && _jsx("p", { className: "ops-note", role: "status", children: install === 'running' ? t('pwsh7Installing', { seconds: elapsed }) : install === 'done' ? t('pwsh7Installed') : `${t('pwsh7Failed')}${installError === '' ? '' : ` ${installError}`}` }), runtime.plan !== undefined && _jsxs("div", { className: "ops-preview", role: "region", "aria-label": t('preview'), children: [_jsx("p", { className: "ops-status-lead", children: t(PLAN_KEYS[runtime.plan.action] ?? PLAN_KEYS['install-bash']) }), _jsx("ul", { children: runtime.plan.details.map((line, index) => _jsx("li", { children: planLine(line, t) }, index)) }), runtime.plan.reason !== undefined && _jsx("p", { className: "ops-note", role: "status", children: runtime.plan.reason }), _jsxs("div", { className: "ops-actions", children: [_jsx("button", { type: "button", className: "ops-primary", disabled: !runtime.plan.available || runtime.busy, onClick: () => void runtime.execute(), children: t('execute') }), _jsx("button", { type: "button", className: "ops-text-button", disabled: runtime.busy, onClick: () => runtime.dismiss(), children: t('dismiss') })] })] }), runtime.busy && _jsx("p", { className: "ops-note", role: "status", children: t('busySeconds', { seconds: workElapsed }) }), runtime.busy && _jsx("button", { type: "button", className: "ops-text-button", onClick: () => runtime.cancel(), children: t('cancel') }), runtime.result !== undefined && _jsxs("div", { className: "ops-result", role: "status", children: [_jsx("p", { children: runtime.result.status === 'completed' ? t('resultApplied') : `${t('resultFailed')}${runtime.result.message}` }), runtime.result.exitCode !== undefined && _jsxs("p", { children: [t('exitCode'), ": ", runtime.result.exitCode ?? '—'] }), runtime.result.effectState === 'unknown' && _jsx("p", { children: t('unknownEffect') })] }), runtime.message !== '' && runtime.snapshot !== undefined && _jsx("p", { className: "ops-field-error", role: "status", children: runtime.message })] }) });
}
