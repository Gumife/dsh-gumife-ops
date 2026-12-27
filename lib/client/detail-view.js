/**
 * The detail section as data: what the operator is told about the running executor.
 *
 * These live apart from the React components on purpose. The page imports react, a peer the
 * host supplies and no test environment resolves, so every decision in here was unreachable
 * from a test while it sat next to the JSX. Nothing else moved: the components still render
 * exactly these values.
 */
import { ROW_ID } from './row-schema.js';

/** This plugin package name; the detail slot is mounted for every plugin. */
const PACKAGE = 'dsh-gumife-ops';

const none = (t) => t('statusNone');
/** One label for the shell implementation behind a resolved path. */
function engineLabel(engine, t) {
    if (engine === 'niubash')
        return t('engineNiubash');
    if (engine === 'msys')
        return t('engineMsys');
    return none(t);
}
/** One label for where the resolved Bash came from. */
function sourceLabel(source, t) {
    switch (source) {
        case 'config': return t('sourceConfig');
        case 'provisioned': return t('sourceProvisioned');
        case 'bundled': return t('sourceBundled');
        case 'path': return t('sourcePath');
        case 'well-known': return t('sourceWellKnown');
        default: return none(t);
    }
}
/** The one sentence that states where the running executor came from. */
function summaryFor(engine, source, t) {
    if (engine === 'niubash') {
        if (source === 'bundled')
            return t('summaryNiubashBundled');
        if (source === 'provisioned')
            return t('summaryNiubashProvisioned');
        return t('summaryNiubashConfigured');
    }
    if (engine === 'msys')
        return source === 'config' ? t('summaryGitConfigured') : t('summaryGitSystem');
    return t('summaryMissing');
}
/**
 * Map a runtime snapshot onto the facts an operator can verify.
 *
 * The summary is derived from what the Host actually resolves per mode, never from
 * an inventory list: a payload shipped inside the package is a working executor
 * even though nothing was installed into `<DSH_HOME>`.
 * @param snapshot - the Host answer, or undefined before the first one.
 * @param t - the row's locale.
 * @returns the fact list and the footnote.
 */
export function statusView(snapshot, t) {
    // A rejected row says so here; the row's help text would describe a deployment that
    // never mounted.
    const note = snapshot?.configError ?? t('runtimeHelp');
    if (snapshot === undefined)
        return { summary: t('summaryNone'), facts: [], note };
    const running = snapshot.modes.filter(mode => mode.enabled && mode.publishesBash);
    const uniform = snapshot.bash;
    const summary = snapshot.modes.length > 0 && running.length === 0 ? t('summaryNoShell')
        : running.length === 0 ? t('summaryMissing')
            : uniform === undefined ? t('summaryMixed')
                : !uniform.available ? t('summaryMissing')
                    : summaryFor(uniform.engine, uniform.source, t);
    const executor = uniform !== undefined
        ? `${engineLabel(uniform.engine, t)}（${sourceLabel(uniform.source, t)}）`
        : running.length === 0 ? none(t) : running.map(mode => `${mode.id}=${engineLabel(mode.engine, t)}`).join(', ');
    const facts = [
        { label: t('statusPlatform'), value: snapshot.platform },
        { label: t('statusExecutor'), value: executor },
        { label: t('statusBashPath'), value: uniform?.file ?? none(t) },
        { label: t('statusGit'), value: snapshot.git.length === 0 ? none(t) : snapshot.git.join(', ') },
        { label: t('statusPwsh'), value: snapshot.powerShell.supported
                ? `${t('statusPwshReady')}${snapshot.powerShell.version === undefined ? '' : `（${snapshot.powerShell.version}）`}`
                : (snapshot.powerShell.unavailable ?? none(t)) },
    ];
    return { summary, facts, note };
}
/** Translate the host's invariant plan lines, keeping any line this page cannot parse. */
export function planLine(line, t) {
    const download = /^Download (\S+)$/.exec(line);
    if (download !== null)
        return t('planDownload', { url: download[1] });
    const version = /^Version: ([\w.]+); bytes: (\d+); SHA-256: ([0-9a-f]+)$/i.exec(line);
    if (version !== null)
        return t('planVersion', { version: version[1], bytes: version[2], sha: version[3] });
    const directory = /^Install into (.+)$/.exec(line);
    if (directory !== null)
        return t('planInstallInto', { directory: directory[1] });
    if (line.startsWith('The pinned archive and executable are verified'))
        return t('planVerified');
    if (line.startsWith('Stop running Bash jobs before removal'))
        return t('planStopJobs');
    return line;
}
/** Whether this subject has a status section at all. */
export function hasStatus(subject) {
    if (subject.kind === 'item')
        return false;
    // The section belongs to this plugin only: the slot is mounted for every detail
    // page, so matching on the subject kind alone painted the card on other plugins.
    if (subject.pkg.name !== PACKAGE)
        return false;
    if (subject.kind === 'bundle')
        return true;
    return subject.row.rowId === ROW_ID;
}
