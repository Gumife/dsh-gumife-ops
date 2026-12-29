/**
 * The per-session switch for the delivery gate.
 *
 * The switch lives in the conversation, not in a file: a session that never typed the phrase is
 * off. Reading the surface back is the same rule config-guard uses for its notice, and a surface
 * that cannot be read is off, never on -- an unreadable session must not inherit the gate.
 */

/** The phrases that switch the gate for one session, read from what the user typed. */
const GATE_ON = /开启交付门|打开交付门|交付门开/;
const GATE_OFF = /关闭交付门|关掉交付门|交付门关/;

/**
 * Whether this session asked for the gate.
 *
 * The last switch the user asked for wins, so a session can be turned on and later off without
 * erasing either fact. Only a real user message can throw the switch: the gate steers with role
 * user too, so its own words are excluded by source.
 *
 * @param session - the agent's session (surface nodes + eventAt).
 * @returns true only when an on phrase is the last switch the user asked for.
 */
export function sessionGateSwitch(session) {
    const nodes = session?.surface?.nodes;
    if (!Array.isArray(nodes))
        return false;
    let on = false;
    try {
        for (const seq of nodes) {
            const data = session.eventAt?.(seq)?.data;
            if (data?.role !== 'user')
                continue;
            if (typeof data.source?.kind === 'string' && data.source.kind.startsWith('dsh-ops:'))
                continue;
            const content = Array.isArray(data.content) ? data.content : [];
            for (const part of content) {
                const text = typeof part?.text === 'string' ? part.text : '';
                if (!text)
                    continue;
                if (GATE_OFF.test(text))
                    on = false;
                else if (GATE_ON.test(text))
                    on = true;
            }
        }
    }
    catch {
        return false;
    }
    return on;
}