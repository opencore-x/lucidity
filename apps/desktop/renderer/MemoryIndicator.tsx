import { useEffect, useState } from 'react';
import { Brain } from 'lucide-react';
import { api } from './api';
import { Popover } from './Popover';

export function MemoryIndicator() {
  const [{ checking, pulse }, setActivity] = useState({ checking: false, pulse: 0 });
  useEffect(() => api?.subscribe(event => {
    if (event.type === 'memoryActivity') setActivity(current => current.checking === event.checking ? current : {
      checking: event.checking,
      pulse: current.pulse + (event.checking ? 1 : 0),
    });
  }), []);

  return <Popover label="Lucidity Memory" className={`memory-indicator${checking ? ' is-checking' : ''}`} showTooltip
    trigger={<>
      <Brain size={16} aria-hidden="true" />
      {pulse > 0 && <span key={pulse} className="memory-indicator-shimmer" aria-hidden="true" />}
    </>}>
    <span role="status">{checking ? 'Checking memory…' : 'Lucidity stores durable memory on your computer.'}</span>
  </Popover>;
}
