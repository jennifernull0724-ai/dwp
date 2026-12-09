import { useCallback, useEffect, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@fluentui/react-components';
import { api } from '../api';
import { Chip, Empty } from '../components/ui';
import { money, shortDate } from '../format';
import { JobView } from '../jobs/JobView';
import { InvoiceView } from './InvoiceView';
import { RequestAssign } from './RequestAssign';
import { SheetEditor } from './RateSheets';

type Tab = 'requests' | 'open' | 'closed' | 'invoices' | 'sheets';

/** Accounting Work Queue: tabs with real attention counts, a list on the left and the selected record on the right. */
export function Queue() {
  const { tab: t, id } = useParams();
  const tab = (['requests', 'open', 'closed', 'invoices', 'sheets'].includes(t ?? '') ? t : 'requests') as Tab;
  const nav = useNavigate();
  const [s, setS] = useState<any>(null);
  const [items, setItems] = useState<any[] | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((x) => x + 1), []);

  useEffect(() => void api.get('/api/accounting/summary').then(setS), [tick, tab, id]);
  useEffect(() => {
    setItems(null);
    const get = async () => {
      if (tab === 'requests') return (await api.get('/api/job-requests')).requests;
      if (tab === 'open') return (await api.get('/api/jobs')).jobs.filter((j: any) => j.status === 'Open');
      if (tab === 'closed') return (await api.get('/api/jobs')).jobs.filter((j: any) => j.status === 'Closed');
      if (tab === 'invoices') return (await api.get('/api/invoices')).invoices;
      return (await api.get('/api/rate-sheets')).sheets;
    };
    void get().then(setItems);
  }, [tab, tick]);

  const tabs: { key: Tab; label: string; count?: number; hot?: boolean }[] = [
    { key: 'requests', label: 'Job Requests', count: s?.requestsToAssign, hot: true },
    { key: 'open', label: 'Open Jobs', count: s?.openJobs },
    { key: 'closed', label: 'Closed Jobs', count: s?.closedNeedingInvoice, hot: true },
    { key: 'invoices', label: 'Invoices', count: s?.invoicesNeedingAction, hot: true },
    { key: 'sheets', label: 'Rate Sheets', count: s?.rateSheets },
  ];

  const row = (it: any) => {
    if (tab === 'requests') return { key: it.id, title: it.number, sub: `${it.company} · ${shortDate(it.workDate)}`, chip: it.status };
    if (tab === 'open' || tab === 'closed') return { key: it.id, title: it.jobNumber, sub: `${it.company} · ${it.location}`, chip: it.billingFlag ? 'Flagged' : it.invoice ? it.invoice.status : tab === 'closed' ? 'Needs invoice' : it.openIssues ? `${it.openIssues} doc issue${it.openIssues === 1 ? '' : 's'}` : undefined };
    if (tab === 'invoices') return { key: it.id, title: `${it.number} · ${it.jobNumber}`, sub: `${it.company} · ${money(it.total)}`, chip: it.status };
    return { key: it.id, title: it.name, sub: `${it.published ? 'Published Rates' : it.customer} · v${it.version} · effective ${shortDate(it.effectiveDate)}`, chip: it.inUse ? 'In use' : undefined };
  };

  const detail = () => {
    if (tab === 'sheets') {
      if (id === 'import') return <SheetEditor mode="import" onSaved={(sid) => { refresh(); nav(`/queue/sheets/${sid}`); }} />;
      if (id === 'new') return <SheetEditor mode="new" onSaved={(sid) => { refresh(); nav(`/queue/sheets/${sid}`); }} />;
      if (id) return <SheetEditor key={id} id={id} mode="edit" onSaved={(sid) => { refresh(); if (sid !== id) nav(`/queue/sheets/${sid}`); }} />;
    } else if (id) {
      if (tab === 'requests') return <RequestAssign id={id} onChanged={refresh} />;
      if (tab === 'invoices') return <InvoiceView id={id} onChanged={refresh} />;
      return <JobView id={id} onChanged={refresh} />;
    }
    return <Empty>Select an item from the list.</Empty>;
  };

  return (
    <>
      <div className="job-header">
        <div className="tabs" role="tablist" style={{ marginTop: 0 }}>
          {tabs.map((x) => (
            <NavLink key={x.key} to={`/queue/${x.key}`} className={tab === x.key ? 'active' : ''}>
              {x.label} {x.count != null && <span className={`chip ${x.hot && x.count > 0 ? 'red' : ''}`} data-testid={`count-${x.key}`}>{x.count}</span>}
            </NavLink>
          ))}
        </div>
      </div>
      <div className="split" style={{ height: 'calc(100vh - 110px)' }}>
        <div className="left">
          {tab === 'sheets' && (
            <div className="pane-head">
              <Button appearance="primary" onClick={() => nav('/queue/sheets/import')}>Import Rate Sheet</Button>
              <Button onClick={() => nav('/queue/sheets/new')}>Add Rate Sheet</Button>
            </div>
          )}
          {items && items.length === 0 && <Empty>{{ requests: 'No job requests yet.', open: 'No open jobs.', closed: 'No closed jobs.', invoices: 'No invoices yet.', sheets: 'No rate sheets yet. Import or add one.' }[tab]}</Empty>}
          {(items ?? []).map((it) => {
            const r = row(it);
            return (
              <div key={r.key} style={{ display: 'flex' }}>
                <button className={`list-row ${id === r.key ? 'active' : ''}`} onClick={() => nav(`/queue/${tab}/${r.key}`)}>
                  <div className="title"><span>{r.title}</span>{r.chip && <Chip>{r.chip}</Chip>}</div>
                  <div className="muted small">{r.sub}</div>
                </button>
                {tab === 'sheets' && <Button size="small" appearance="subtle" onClick={() => nav(`/queue/sheets/${r.key}`)}>Edit</Button>}
              </div>
            );
          })}
        </div>
        <div className="right">{detail()}</div>
      </div>
    </>
  );
}
