// Run with Node.js 24+ from a source checkout. No npm install or network needed.
import { strict as assert } from 'node:assert';
import { demoSession } from '../web/packs.ts';
import { evaluate, initial, advance, restart } from '../web/team.ts';
import { seatHistory } from '../web/seatHistory.ts';

// Keep the instructor settings and all decisions before the chosen round.
// Both runs use the same decision rule: proceed only on a matching report.
function compare(session, index, action) {
  const start = restart(session, index);
  const sent = advance(start, index * 2, 'receive', action);
  const { valid } = evaluate(sent).rounds[index];
  const decided = advance(sent, index * 2 + 1, 'review', valid ? 'approve' : 'hold');
  const result = evaluate(decided);
  const r = result.rounds[index];
  const decision = r.t + 1;
  const view = seatHistory(result, decision);
  const late = r.query?.status === 'late';
  if (late) {
    const after = seatHistory(result, r.query.at);
    assert.deepEqual(after.review, view.review);
  }
  return {
    scene: r.id,
    handoff: action,
    received: r.received?.rev ?? '–',
    deadline: decision,
    reply: r.query?.at ?? '–',
    submitted: r.submitted?.rev ?? '–',
    required: r.current.rev,
    decision: view.review.choice,
  };
}
const delayed = demoSession();
const normal = {
  ...initial,
  actions: ['relay', 'approve', 'relay', 'hold'],
};
const rows = [
  compare(delayed, 1, 'query'),
  compare(delayed, 1, 'relay'),
  compare(normal, 2, 'query'),
  compare(normal, 2, 'relay'),
];
console.table(rows);
assert.deepEqual(rows.map(r => r.decision), ['hold', 'approve', 'approve', 'hold']);
