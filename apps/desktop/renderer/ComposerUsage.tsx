import { AccountUsage } from './AccountUsage';
import { useCallback, useEffect, useState } from 'react';
import { ChartNoAxesColumn, RefreshCw } from 'lucide-react';
import { usageRows } from '@lucidity/shared';
import type { SubscriptionUsage } from '../src/protocol';
import { api } from './api';
import { ComposerPopover } from './ComposerPopover';

export function ComposerUsage({ usage, settings }: { usage: SubscriptionUsage; settings: () => void }) {
  if (usage.accountScope) return <AccountUsage scope={usage.accountScope} settings={settings} />;
  return <ProviderUsage usage={usage} />;
}

function ProviderUsage({ usage }: { usage: SubscriptionUsage }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const { scope, sections, notice } = usage;
  const readable = sections.filter(section => section.canRead).map(section => section.provider).join(',');
  const refreshing = sections.some(section => section.loading);
  const initialLoading = open && !!readable && !sections.some(section => section.checked);
  useEffect(() => {
    if (!open || !readable) return;
    const read = () => { void api.request('readUsage', { scope }).catch(() => {}); };
    read();
    const timer = setInterval(read, 60_000);
    return () => clearInterval(timer);
  }, [open, readable, scope]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [open]);
  const changeOpen = useCallback((next: boolean) => {
    if (next) setNow(Date.now());
    setOpen(next);
  }, []);
  return <ComposerPopover open={open} onOpenChange={changeOpen} loading={initialLoading} icon={<ChartNoAxesColumn size={16} />}
    label="Check usage" loadingLabel="Checking usage…" triggerClassName="composer-usage-trigger" panelLabel="Usage">
    <div className="composer-mcp-heading">
      <span>Usage</span>
      <button type="button" className="icon-button" aria-label="Refresh usage" aria-disabled={refreshing || !readable}
        title={refreshing ? 'Refreshing usage…' : 'Refresh usage'}
        onClick={() => { if (!refreshing && readable) void api.request('readUsage', { scope, refresh: true }).catch(() => {}); }}>
        <RefreshCw size={14} className={refreshing ? 'mcp-refresh-spinner' : undefined} />
      </button>
    </div>
    <div className="composer-mcp-content composer-usage-content">
      {notice && <p className="composer-mcp-empty" role="status">{notice}</p>}
      {sections.flatMap(section => usageRows(section, now).map(row => (
        <div className="composer-usage-row" key={row.id}>
          <div className="composer-usage-reading">
            <span>{row.title}{row.period && <small>{row.period}</small>}</span>
            {row.progress !== null && <span>{row.percentage}</span>}
          </div>
          {row.progress !== null && <progress aria-hidden="true" value={row.progress} max={1} />}
          <div className="composer-usage-detail">
            {section.data?.windows.length === 0 && !section.notice ? 'No usage windows reported.' : row.detail}
          </div>
        </div>
      )))}
    </div>
  </ComposerPopover>;
}
