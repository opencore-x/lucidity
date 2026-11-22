import type { PlanItem, WorktreePlan } from '@lucidity/shared';
export type PlanDraft = Pick<WorktreePlan, 'title' | 'items' | 'retired'>;

/** Apply the edits the person reviewed, retaining unrelated changes from the agent. */
export function reconcilePlanDraft(base: PlanDraft, draft: PlanDraft, current: PlanDraft): PlanDraft {
  const original = new Map(base.items.map(i => [i.id, i]));
  const local = new Map(draft.items.map(i => [i.id, i]));
  const changed = (a: PlanItem, b: PlanItem) => a.text !== b.text || a.status !== b.status || a.evidence !== b.evidence;
  const merged = current.items.filter(i => !original.has(i.id) || local.has(i.id)).map(item => {
    const before = original.get(item.id), edit = local.get(item.id);
    if (!before || !edit) return item;
    return { ...item, ...(edit.text !== before.text ? { text: edit.text } : {}),
      ...(edit.status !== before.status ? { status: edit.status } : {}),
      ...(edit.evidence !== before.evidence ? { evidence: edit.evidence } : {}) };
  });
  for (const item of draft.items) {
    const before = original.get(item.id);
    if (!merged.some(i => i.id === item.id) && (!before || changed(before, item))) merged.push(item);
  }
  const existingOrder = draft.items.filter(i => original.has(i.id)).map(i => i.id);
  const oldOrder = base.items.filter(i => local.has(i.id)).map(i => i.id);
  const reordered = JSON.stringify(existingOrder) !== JSON.stringify(oldOrder);
  const ordered = reordered ? [...draft.items.flatMap(i => merged.find(m => m.id === i.id) ?? []), ...merged.filter(i => !local.has(i.id))] : merged;
  return { title: draft.title === base.title ? current.title : draft.title,
    retired: draft.retired === base.retired ? current.retired : draft.retired, items: ordered };
}
