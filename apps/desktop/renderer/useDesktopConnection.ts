import { useEffect, useState } from 'react';
import type { ConnectionView } from '../src/protocol';
import { api } from './api';

export function useDesktopConnection() {
  const [view, setView] = useState<ConnectionView>();
  useEffect(() => {
    let active = true, received = false;
    const unsubscribe = api.subscribe(event => {
      if (event.type === 'connection') { received = true; if (active) setView(event.connection); }
    });
    void api.request('connection', undefined).then(value => { if (active && !received) setView(value); }, () => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  return view;
}
