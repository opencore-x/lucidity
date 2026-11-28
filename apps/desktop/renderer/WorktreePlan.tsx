import { useId, useState } from 'react';
import { Check, ChevronRight, Circle, CircleDot, Pause } from 'lucide-react';
import type { PlanItem, WorktreePlan as Plan } from '@lucidity/shared';

const labels: Record<PlanItem['status'], string> = { planned: 'Planned', working: 'Working', waiting: 'Waiting for you', blocked: 'Blocked', complete: 'Complete' };
export function WorktreePlan({ plan }: { plan: Plan }) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const complete = plan.items.filter(i => i.status === 'complete').length;
  const current = plan.items.find(i => i.status === 'working') ?? plan.items.find(i => i.status !== 'complete');
  const preview = plan.items.filter(i => i.status !== 'complete').slice(0, 4);
  if (current && !preview.includes(current)) preview[preview.length - 1] = current;
  const items = expanded ? plan.items : plan.retired ? [] : preview;
  const shown = items.length ? items : !plan.retired && complete === plan.items.length ? plan.items.slice(-2) : [];
  return <section className={`worktree-plan${plan.retired ? ' is-retired' : ''}`} aria-label="Plan">
    <header><span className="plan-label">Plan</span><span className="plan-count">{plan.retired ? 'Retired' : `${complete} of ${plan.items.length}`}</span>
    </header>
    <h3>{plan.title}</h3>
    <ol id={listId}>{shown.map(item => {
      const Icon = item.status === 'complete' ? Check : item.status === 'working' ? CircleDot : item.status === 'waiting' ? Pause : Circle;
      return <li key={item.id} className={`plan-item is-${item.status}`} aria-current={!plan.retired && current?.id === item.id ? 'step' : undefined}>
        <Icon size={14} aria-hidden="true" />
        <div><span>{item.text}</span><div className="plan-item-meta">
          {item.evidence ? <details>
            <summary><small>{labels[item.status]}</small><span><ChevronRight size={10} aria-hidden="true" />Evidence</span></summary>
            <p>{item.evidence}</p>
          </details> : <small>{labels[item.status]}</small>}
          </div>
        </div>
      </li>;
    })}</ol>
    {(plan.items.length > shown.length || expanded) && <button className="activity-read-more" aria-expanded={expanded} aria-controls={listId}
      onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : `Show all ${plan.items.length} steps`}</button>}
  </section>;
}
