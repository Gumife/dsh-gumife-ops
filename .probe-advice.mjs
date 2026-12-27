
import { toOutcome } from './lib/projections/ptc/outcome.js';
for (const d of ['j-abc123', 'j-7f3a1c2e-9b4d-4e5f-8a6b-1c2d3e4f5a6b', 'ref://x/y']) {
  const out = toOutcome('batch', { action: 'plan' }, { status: 'partial', done: 0, failed: 1, detailsRef: d });
  console.log(JSON.stringify(d), '=>', out.error ? out.error.code + ' | ' + out.error.nextAction : JSON.stringify(out));
}
