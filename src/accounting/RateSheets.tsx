import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Field, Input } from '@fluentui/react-components';
import { readSheet } from 'read-excel-file/browser';
import { api, errorList } from '../api';
import { Banner, ErrorList } from '../components/ui';
import { todayISO } from '../format';

interface Row { code: string; description: string; unit: string; rate: string }
const blankRow = (): Row => ({ code: '', description: '', unit: 'hr', rate: '' });

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const guess = (headers: string[], names: string[]) => headers.findIndex((h) => names.some((n) => h.toLowerCase().includes(n)));

function rowProblem(r: Row): string | null {
  if (!r.description.trim()) return 'Enter a description';
  if (!r.unit.trim()) return 'Enter a unit';
  if (r.rate.trim() === '' || !Number.isFinite(Number(r.rate.replace(/[$,]/g, ''))) || Number(r.rate.replace(/[$,]/g, '')) < 0) return 'Enter a rate';
  return null;
}

/** Add, edit or import one rate sheet. Saving an in-use sheet creates a new effective-dated version. */
export function SheetEditor({ id, mode, onSaved }: { id?: string; mode: 'edit' | 'new' | 'import'; onSaved: (id: string) => void }) {
  const [name, setName] = useState('');
  const [published, setPublished] = useState(false);
  const [customer, setCustomer] = useState('');
  const [effective, setEffective] = useState(todayISO());
  const [rows, setRows] = useState<Row[]>([blankRow()]);
  const [inUse, setInUse] = useState(false);
  const [latest, setLatest] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  // Import state
  const [raw, setRaw] = useState<string[][] | null>(null);
  const [map, setMap] = useState({ description: -1, unit: -1, rate: -1, code: -1 });
  const [imported, setImported] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setErrors([]); setMsg(''); setRaw(null); setImported(false);
    if (mode === 'edit' && id) {
      api.get(`/api/rate-sheets/${id}`).then((r) => {
        setName(r.sheet.name); setPublished(r.sheet.published); setCustomer(r.sheet.customer ?? ''); setEffective(r.sheet.effectiveDate);
        setRows(r.items.map((i: any) => ({ code: i.code, description: i.description, unit: i.unit, rate: String(i.rate) })));
        setInUse(r.sheet.inUse); setLatest(r.sheet.latest);
      }).catch((e) => setErrors(errorList(e)));
    } else {
      setName(''); setPublished(false); setCustomer(''); setEffective(todayISO()); setRows([blankRow()]); setInUse(false); setLatest(true);
    }
  }, [id, mode]);

  const choose = async (f: File) => {
    setErrors([]);
    try {
      const data = /\.xlsx?$/i.test(f.name)
        ? ((await readSheet(f)) as unknown as unknown[][]).map((r) => r.map((c) => (c == null ? '' : String(c))))
        : parseCsv(await f.text());
      if (data.length < 2) throw new Error('That file has no rows to import.');
      const headers = data[0].map((h) => String(h));
      setRaw(data);
      setMap({ description: guess(headers, ['descr', 'item', 'name']), unit: guess(headers, ['unit', 'uom']), rate: guess(headers, ['rate', 'price', 'cost']), code: guess(headers, ['code', 'sku', 'no']) });
      if (!name) setName(f.name.replace(/\.[^.]+$/, ''));
    } catch (e) {
      setErrors([e instanceof Error ? e.message : 'Could not read that file.']);
    }
  };

  const applyMapping = () => {
    if (!raw) return;
    const cell = (r: string[], i: number) => (i >= 0 ? String(r[i] ?? '').trim() : '');
    setRows(raw.slice(1).map((r) => ({ code: cell(r, map.code), description: cell(r, map.description), unit: cell(r, map.unit), rate: cell(r, map.rate).replace(/[$,]/g, '') })));
    setImported(true);
  };

  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const problems = rows.map(rowProblem);
  const bad = problems.filter(Boolean).length;

  const save = async () => {
    setErrors([]); setMsg('');
    if (bad) return setErrors([`Fix ${bad} line${bad === 1 ? '' : 's'} marked in red before saving.`]);
    const body = { name, published, customer, effectiveDate: effective, items: rows.map((r) => ({ code: r.code, description: r.description, unit: r.unit, rate: Number(r.rate.replace(/[$,]/g, '')) })) };
    try {
      const r = mode === 'edit' && id ? await api.put(`/api/rate-sheets/${id}`, body) : await api.post('/api/rate-sheets', body);
      setMsg(r.newVersion ? 'Saved as a new effective-dated version. Earlier work keeps its pricing.' : 'Saved.');
      onSaved(r.sheet.id);
    } catch (e) {
      setErrors(errorList(e));
    }
  };

  if (mode === 'import' && !imported) {
    const headers = raw?.[0] ?? [];
    const sel = (k: keyof typeof map) => (
      <select value={map[k]} onChange={(e) => setMap({ ...map, [k]: Number(e.target.value) })} style={{ minHeight: 36 }}>
        <option value={-1}>— none —</option>
        {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
      </select>
    );
    return (
      <div className="page">
        <h1 className="page-title">Import Rate Sheet</h1>
        <ErrorList messages={errors} />
        <section className="card">
          <div className="muted">Choose an Excel (.xlsx) or CSV file. You can match the columns and fix any line before anything is saved.</div>
          <input ref={file} type="file" accept=".csv,.xlsx" hidden onChange={(e) => e.target.files?.[0] && void choose(e.target.files[0])} />
          <div><Button size="large" appearance="primary" onClick={() => file.current?.click()}>Choose file</Button></div>
        </section>
        {raw && (
          <section className="card">
            <div className="card-title">Match columns</div>
            <div className="grid-4">
              <Field label="Description">{sel('description')}</Field>
              <Field label="Unit">{sel('unit')}</Field>
              <Field label="Rate">{sel('rate')}</Field>
              <Field label="Code (optional)">{sel('code')}</Field>
            </div>
            <div className="table-wrap">
              <table className="t">
                <thead><tr>{headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
                <tbody>{raw.slice(1, 6).map((r, i) => <tr key={i}>{headers.map((_, k) => <td key={k}>{r[k]}</td>)}</tr>)}</tbody>
              </table>
            </div>
            <div className="muted small">Showing the first {Math.min(5, raw.length - 1)} of {raw.length - 1} lines.</div>
            <div><Button appearance="primary" disabled={map.description < 0 || map.unit < 0 || map.rate < 0} onClick={applyMapping}>Preview lines</Button></div>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="page">
      <h1 className="page-title">{mode === 'edit' ? 'Edit Rate Sheet' : mode === 'import' ? 'Review imported Rate Sheet' : 'Add Rate Sheet'}</h1>
      {mode === 'edit' && inUse && <Banner tone="info">This sheet is used by jobs. Saving creates a new version; choose an effective date later than the current one so earlier work keeps its pricing.</Banner>}
      {mode === 'edit' && !latest && <Banner tone="warning">A newer version of this sheet exists. Open that one to edit.</Banner>}
      <ErrorList messages={errors} />
      {msg && <Banner tone="success">{msg}</Banner>}
      <section className="card">
        <div className="grid-2">
          <Field label="Sheet name" required><Input value={name} onChange={(_, d) => setName(d.value)} /></Field>
          <Field label="Effective date" required><Input type="date" value={effective} onChange={(_, d) => setEffective(d.value)} /></Field>
          <Field label="Customer" required={!published}><Input disabled={published} value={published ? '' : customer} onChange={(_, d) => setCustomer(d.value)} /></Field>
          <Field label=" "><Checkbox label="Published Rates (not tied to one customer)" checked={published} onChange={(_, d) => setPublished(!!d.checked)} /></Field>
        </div>
      </section>
      <section className="card">
        <div className="row between"><div className="card-title">Line items ({rows.length})</div><Button size="small" onClick={() => setRows([...rows, blankRow()])}>Add line</Button></div>
        {imported && bad > 0 && <Banner tone="warning">{bad} line{bad === 1 ? ' needs' : 's need'} fixing before this can be saved.</Banner>}
        <div className="table-wrap">
          <table className="t">
            <thead><tr><th>Code</th><th>Description</th><th>Unit</th><th>Rate</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={problems[i] ? 'sel' : ''}>
                  <td><Input value={r.code} onChange={(_, d) => patch(i, { code: d.value })} /></td>
                  <td><Input value={r.description} aria-label="Description" onChange={(_, d) => patch(i, { description: d.value })} /></td>
                  <td style={{ width: 90 }}><Input value={r.unit} aria-label="Unit" onChange={(_, d) => patch(i, { unit: d.value })} /></td>
                  <td style={{ width: 130 }}><Input value={r.rate} aria-label="Rate" inputMode="decimal" onChange={(_, d) => patch(i, { rate: d.value })} /></td>
                  <td>{problems[i] && <span className="small" style={{ color: 'var(--red-dark)' }}>{problems[i]}</span>} <Button size="small" onClick={() => setRows(rows.filter((_, k) => k !== i))}>Remove</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div><Button appearance="primary" size="large" disabled={mode === 'edit' && !latest} onClick={save}>Save Rate Sheet</Button></div>
      </section>
    </div>
  );
}
