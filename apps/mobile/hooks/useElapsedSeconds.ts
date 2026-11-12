import * as React from 'react';
import { turnElapsedSeconds, type TurnTiming } from '@lucidity/shared';

export function useElapsedSeconds(active: boolean, timing: TurnTiming): number {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    if (!active || timing.startedAt === undefined || timing.finishedAt !== undefined) return;
    const timer = setInterval(() => tick(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [active, timing.startedAt, timing.finishedAt]);
  return turnElapsedSeconds(timing) ?? 0;
}
