import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcilePlanDraft, type PlanDraft } from '../renderer/planDraft';
const base: PlanDraft = { title: 'Ship', retired: false, items: [{ id: 'a', text: 'Implement', status: 'planned' }, { id: 'b', text: 'Test', status: 'planned' }] };
test('reviewed plan edits preserve remote additions and unrelated field changes', () => {
  const draft: PlanDraft = { ...base, items: [{ ...base.items[0]!, status: 'working' }, base.items[1]!] };
  const current: PlanDraft = { ...base, title: 'Ship safely', items: [{ ...base.items[0]!, text: 'Implement safely' }, ...base.items.slice(1), { id: 'c', text: 'Deploy', status: 'planned' }] };
  const merged = reconcilePlanDraft(base, draft, current);
  assert.equal(merged.title, 'Ship safely');
  assert.deepEqual(merged.items[0], { id: 'a', text: 'Implement safely', status: 'working' });
  assert.equal(merged.items[2]?.id, 'c');
});
test('reviewed ordering and removals survive while untouched remote removals stay removed', () => {
  const draft = { ...base, items: [...base.items].reverse() };
  assert.deepEqual(reconcilePlanDraft(base, draft, base).items.map(i => i.id), ['b', 'a']);
  assert.deepEqual(reconcilePlanDraft(base, { ...base, items: [base.items[1]!] }, base).items.map(i => i.id), ['b']);
  assert.deepEqual(reconcilePlanDraft(base, base, { ...base, items: [base.items[1]!] }).items.map(i => i.id), ['b']);
});
test('an explicitly edited removed step is retained for review and cleared evidence is not restored', () => {
  const completed: PlanDraft = { ...base, items: [{ ...base.items[0]!, status: 'complete', evidence: 'Old check' }, base.items[1]!] };
  const draft: PlanDraft = { ...base, items: [{ ...base.items[0]!, status: 'working' }, base.items[1]!] };
  assert.equal(reconcilePlanDraft(completed, draft, completed).items[0]?.evidence, undefined);
  assert.ok(reconcilePlanDraft(base, draft, { ...base, items: [base.items[1]!] }).items.some(i => i.id === 'a'));
});
