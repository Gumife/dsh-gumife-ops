import { inspectPresentation, isPtcProbe } from './presentation.js';
import { rootOf } from '../adapter/dsh/root.js';
const owners = new WeakMap();
/** A token shortened for a rejection message: long enough to compare, short enough to read. */
const short = (value) => String(value ?? '(none)').slice(0, 12);
export function acquireResultAdmission(ctx) {
    const root = rootOf(ctx);
    let owner = owners.get(root);
    if (!owner) {
        let revision = 0;
        owner = { refs: 0, active: new Map(), revision: () => revision, bump() { ++revision; } };
        owners.set(root, owner);
    }
    const owned = owner;
    // Subscribe on the caller's own context with `global`, never on the root alone:
    // dsh-tui's root-capability guard refuses `root.events.on` from a plugin activation,
    // and the row that attaches the native tools runs as one, which failed the whole
    // agent mount. `global` keeps the root-level dispatch these listeners were written against.
    const unwatchPrompt = ctx.on('system-prompt/change', () => { owned.bump(); }, { global: true });
    const unwatch = ctx.on('tools/execute', async (exec, next) => {
        // What the hook actually saw, so a refusal can say whether the root call was never offered to
        // it or was offered and failed one of the four conditions below.
        if (exec.name === 'run_code')
            owned.lastSeen = { parent: Boolean(exec.parent), agent: Boolean(exec.agent), token: short(exec.token) };
        // ToolExecution carries no `toolSet`: the dispatch hands over callId, rootCallId, name,
        // schema, arguments, agent, toolStep, parent and signal. Requiring a field that is never
        // there refused every root call, so nothing was ever registered and every put was denied
        // for want of a parent it could never have had.
        if (exec.name !== 'run_code' || exec.parent || !exec.agent)
            return next();
        owned.active.set(exec.token, exec);
        try {
            return await next();
        }
        finally {
            owned.active.delete(exec.token);
        }
    }, { global: true });
    ++owned.refs;
    let disposed = false;
    return {
        async authorize(exec) {
            // A refusal used to be a bare `undefined`, so every caller could only guess why. The
            // reason travels with the denial now: an authorization that fails silently is the one
            // kind of failure nobody can fix.
            const deny = (reason) => {
                owned.lastDenial = reason;
                return undefined;
            };
            // `parent` is { token, host }; the map is keyed by the token it carries.
            const parent = exec.parent && owned.active.get(exec.parent.token);
            if (disposed)
                return deny('the admission was disposed');
            if (!parent)
                return deny('no live run_code parent is active for this call (parent=' + short(exec.parent && exec.parent.token)
                    + ', active=' + owned.active.size + ' ' + JSON.stringify([...owned.active.keys()].map(short))
                    + ', run_code seen=' + JSON.stringify(owned.lastSeen ?? null) + ')');
            if (parent.agent !== exec.agent)
                return deny('the parent belongs to a different agent');
            if (parent.rootCallId !== exec.rootCallId)
                return deny('the parent has a different rootCallId');
            if (parent.signal.aborted || exec.signal.aborted)
                return deny('the call was aborted');
            const prompt = ctx.get('systemPrompt');
            if (!prompt || !exec.agent)
                return undefined;
            const revision = owned.revision();
            // Carry the same grant through later asynchronous preflight. A successful
            // probe is not a permanent authorization to touch result storage.
            const current = () => !disposed && revision === owned.revision() && owned.active.get(parent.token) === parent
                && exec.parent.token === parent.token && parent.agent === exec.agent
                && parent.rootCallId === exec.rootCallId && !parent.signal.aborted && !exec.signal.aborted;
            let assembly;
            try {
                assembly = await inspectPresentation(prompt, exec.agent, exec.signal);
            }
            catch (error) {
                return deny('inspectPresentation threw: ' + (error instanceof Error ? error.message : String(error)));
            }
            if (!current())
                return deny('the grant stopped holding before it was spent');
            // The probe above is assembled without a step, and 0.3.0 renders the PTC-only
            // section's text per step, so that text is always empty here. The strict text test therefore said
            // "not PTC" for the very scope it was asked about. The stepless judgement keeps the part
            // that still holds without a step -- exactly one tool, and it is run_code.
            if (!isPtcProbe(assembly))
                return deny('the assembly is not PTC: ' + JSON.stringify(assembly ?? null).slice(0, 140));
            return current;
        },
        denial() {
            return owned.lastDenial;
        },
        dispose() {
            if (disposed)
                return;
            disposed = true;
            if (typeof unwatch === 'function')
                unwatch();
            if (typeof unwatchPrompt === 'function')
                unwatchPrompt();
            if (--owned.refs === 0) {
                owned.active.clear();
                if (owners.get(root) === owned)
                    owners.delete(root);
            }
        },
    };
}
