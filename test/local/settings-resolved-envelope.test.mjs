// L19: split() used to accept the module's own resolved slice, {enabled, config}. Nothing wrote
// that shape: the resolvers reject it, and one that accepted it would keep an empty raw body — so
// a save built from it would write the switch and drop every knob.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { hostConfig, resolveMergedConfig } = await import('../../lib/settings/merged.js');

let failed = 0;
const check = (name, ok, note = '') => {
    if (ok) {
        console.log(`  ok   ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL ${name}${note === '' ? '' : ` — ${note}`}`);
};
const threw = (run) => {
    try {
        run();
        return undefined;
    }
    catch (error) {
        return error;
    }
};

const SECTIONS = ['minimal', 'standard', 'ptc', 'cordis', 'discovery', 'download-guard',
    'resultCache', 'panel', 'tui', 'disk'];

console.log('the resolved envelope is refused, by name');
{
    const resolved = resolveMergedConfig({});
    for (const section of SECTIONS) {
        const state = resolved[section];
        const error = threw(() => resolveMergedConfig({ [section]: { enabled: state.enabled, config: state.config } }));
        check(`${section}: the resolved slice is refused`, error?.name === 'ConfigError', error?.name);
        check(`${section}: the message names the section`, error?.message.includes(section), error?.message);
        check(`${section}: the message says what to pass instead`,
            error?.message.includes("write the section's own keys instead"), error?.message);
    }
}

console.log('the save the Host actually writes reads back intact');
{
    const row = {
        panel: { enabled: true, textLimit: 123 },
        tui: { enabled: true, maxSessions: 2 },
        resultCache: { enabled: true, maxAgeMs: 1000 },
        'download-guard': { enabled: true },
        discovery: { enabled: true },
    };
    const written = hostConfig(row);
    check('the saved row keeps the knobs', written.panel.textLimit === 123
        && written.tui.maxSessions === 2
        && written.resultCache.maxAgeMs === 1000 && written.discovery.enabled === true,
    JSON.stringify(written.panel) + ' ' + JSON.stringify(written.tui));
    // This is the round trip a save performs: the editor persists what hostConfig returned and
    // the row is resolved again from that text on the next load.
    const again = resolveMergedConfig(written);
    check('and resolves back to the same values', again.panel.config.textLimit === 123
        && again.tui.config.maxSessions === 2
        && again.resultCache.config.maxAgeMs === 1000 && again.discovery.enabled === true);
    check('the enabled flags survive too', again.panel.enabled === true && again.resultCache.enabled === true);
}

console.log('a save can no longer be built from the resolved shape');
{
    const resolved = resolveMergedConfig({ panel: { enabled: true, textLimit: 500 } });
    const error = threw(() => hostConfig({ panel: { enabled: true, config: resolved.panel.config } }));
    check('hostConfig refuses it as well', error?.name === 'ConfigError', error?.name);
}

console.log('the one section whose resolved body is also raw still unwraps');
{
    const merged = resolveMergedConfig({ other: { config: { pwsh7Link: true } } });
    check('other keeps accepting its own body', merged.other.config.pwsh7Link === true);
    check('and reports it as raw', merged.other.raw.pwsh7Link === true);
}

console.log(`\n${failed === 0 ? 'PASS' : `FAIL ${failed}`}`);
process.exit(failed === 0 ? 0 : 1);
