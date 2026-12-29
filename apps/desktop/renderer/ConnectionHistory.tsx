import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ConnectionHealth } from '@lucidity/shared';
import { connectionHours, readingLevel, type Hour } from './connectionHealthModel';
import './connectionHistory.css';

function duration(ms: number) {
  if (ms > 0 && ms < 1000) return '<1 sec';
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${seconds % 60} sec` : `${seconds} sec`;
}

function description(hour: Hour) {
  if (!hour.observed) return 'No observed data.';
  const stats = `${hour.drops} ${hour.drops === 1 ? 'drop' : 'drops'} · ${duration(hour.downtime)} disconnected · Longest drop ${duration(hour.longest)}.`;
  const cause = hour.causes.length ? ` ${hour.causes.join(' · ')}.` : '';
  const partial = hour.observed < hour.end - hour.start ? ' Part of this hour was observed.' : '';
  return stats + cause + partial;
}

const dayLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const hourLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function ConnectionHistory({ report, now }: { report?: ConnectionHealth; now: number }) {
  const titleId = useId();
  const chart = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<number>();
  const [hovered, setHovered] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const today = new Date(now).setHours(0, 0, 0, 0);
  const graphTime = Math.max(today, Math.min(now, report?.sampledAt ?? today));
  const days = useMemo(() => connectionHours(report, graphTime), [report, graphTime]);
  const cells = days.flat();
  const current = cursor ?? cells.length - 24 + new Date(now).getHours();
  const active = hovered ?? focused;
  const hour = active === undefined ? undefined : cells[active];
  const anchor = active === undefined ? undefined : chart.current?.querySelector<HTMLElement>(`[data-hour="${active}"]`);
  const time = (value: Hour) => `${dayLabel.format(value.start)}, ${hourLabel.format(value.start)} to ${hourLabel.format(value.end)}`;
  function move(event: KeyboardEvent, index: number) {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -24, ArrowDown: 24 };
    const offset = offsets[event.key as keyof typeof offsets];
    if (!offset) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(cells.length - 1, index + offset));
    chart.current?.querySelector<HTMLElement>(`[data-hour="${next}"]`)?.focus();
  }
  return <section className="connection-history" aria-labelledby={titleId}>
    <div className="connection-history-heading"><strong id={titleId}>Connection history</strong><span>Last 15 days · Local time</span></div>
    <div ref={chart} className="connection-history-chart" role="grid" aria-labelledby={titleId}
      onPointerLeave={() => setHovered(undefined)}>
      <div className="connection-history-axis" aria-hidden="true">
        {[0, 6, 12, 18, 23].map(h => <span key={h} style={{ gridColumn: h + 2 }}>{String(h).padStart(2, '0')}</span>)}
      </div>
      {days.map((hours, day) => <div key={hours[0]!.start} role="row" className="connection-history-row">
        <span className="connection-history-date" role="rowheader">{[0, 4, 9, 14].includes(day) ? dayLabel.format(hours[0]!.start) : ''}</span>
        {hours.map((value, col) => {
          const index = day * 24 + col;
          return <span key={col} role="gridcell" className={`connection-hour ${readingLevel(value)}`} data-hour={index}
            tabIndex={index === current ? 0 : -1} aria-label={`${time(value)}. ${description(value)}`}
            onPointerEnter={() => setHovered(index)}
            onFocus={() => { setCursor(index); setFocused(index); }}
            onBlur={() => setFocused(undefined)}
            onKeyDown={event => move(event, index)} />;
        })}
      </div>)}
      {hour && anchor && <div role="tooltip" className="connection-hour-tooltip"
        style={{ left: `clamp(0px, ${anchor.offsetLeft}px, calc(100% - min(216px, 100%)))`, top: anchor.offsetTop + anchor.offsetHeight + 5 }}>
        <strong>{time(hour)}</strong><span>{description(hour)}</span>
      </div>}
    </div>
    <div className="connection-history-legend">
      <span>Stable</span><span className="connection-history-scale" aria-hidden="true">
        {['stable', 'low', 'medium', 'high', 'severe'].map(level => <i className={`connection-hour ${level}`} key={level} />)}
      </span><span>More downtime</span>
      <span className="connection-history-key"><i className="connection-hour inactive" /> Inactive</span>
      <span className="connection-history-key"><i className="connection-hour missing" /> No data</span>
    </div>
  </section>;
}
