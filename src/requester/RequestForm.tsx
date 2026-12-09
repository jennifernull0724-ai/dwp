import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Field, Input, Select, Textarea } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { useAuth } from '../auth';
import { Banner, ErrorList } from '../components/ui';
import { todayISO } from '../format';
import { newId } from '../../shared/report';
import { OFFICE_LOCATIONS, REQUESTED_PRICING_METHODS, WORK_TYPES } from '../../shared/constants';

const blank = {
  company: '', contactName: '', phone: '', email: '', workDate: todayISO(), location: '', scope: '', whiteHatName: '',
  requestedPricing: '', workType: '', officeLocation: '', officeOther: '',
};

/** Request a Job Number. Opened on an existing request that Accounting sent back, it resubmits the same request. */
export function RequestForm() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const key = useRef(newId());
  const [f, setF] = useState({ ...blank, whiteHatName: user!.role === 'whitehat' ? user!.name : '' });
  const [info, setInfo] = useState<{ note: string | null; number: string } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof blank) => (_: unknown, d: { value: string }) => setF((p) => ({ ...p, [k]: d.value }));

  useEffect(() => {
    if (!id) return;
    api.get(`/api/job-requests/${id}`).then(({ request: r }) => {
      setInfo({ note: r.infoNote, number: r.number });
      setF({ company: r.company, contactName: r.contactName, phone: r.phone, email: r.email, workDate: r.workDate, location: r.location, scope: r.scope, whiteHatName: r.whiteHatName, requestedPricing: r.requestedPricing, workType: r.workType, officeLocation: r.officeLocation, officeOther: r.officeOther });
    }).catch((e) => setErrors(errorList(e)));
  }, [id]);

  const submit = async () => {
    setBusy(true);
    setErrors([]);
    try {
      if (id) await api.put(`/api/job-requests/${id}`, f);
      else await api.post('/api/job-requests', { ...f, submissionKey: key.current });
      nav('/my');
    } catch (e) {
      setErrors(errorList(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <h1 className="page-title">{id ? `Update ${info?.number ?? 'request'}` : 'Request a Job Number'}</h1>
      {info?.note && <Banner tone="warning" title="Accounting asked:">{info.note}</Banner>}
      <section className="card">
        <div className="card-title">Customer</div>
        <div className="grid-2">
          <Field label="Customer company" required><Input value={f.company} onChange={set('company')} /></Field>
          <Field label="Customer contact" required><Input value={f.contactName} onChange={set('contactName')} /></Field>
          <Field label="Customer phone" required><Input type="tel" value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Customer email" required><Input type="email" value={f.email} onChange={set('email')} /></Field>
        </div>
      </section>
      <section className="card">
        <div className="card-title">Work</div>
        <div className="grid-2">
          <Field label="Date of work" required><Input type="date" value={f.workDate} onChange={set('workDate')} /></Field>
          <Field label="White Hat name"><Input value={f.whiteHatName} onChange={set('whiteHatName')} /></Field>
        </div>
        <Field label="Location" required><Input value={f.location} onChange={set('location')} /></Field>
        <Field label="Scope" required><Textarea rows={4} value={f.scope} onChange={set('scope')} /></Field>
        <div className="grid-3">
          <Field label="Requested pricing" required>
            <Select value={f.requestedPricing} onChange={set('requestedPricing')}>
              <option value="">Choose…</option>
              {REQUESTED_PRICING_METHODS.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
          <Field label="Work type" required>
            <Select value={f.workType} onChange={set('workType')}>
              <option value="">Choose…</option>
              {WORK_TYPES.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
          <Field label="Office location" required>
            <Select value={f.officeLocation} onChange={set('officeLocation')}>
              <option value="">Choose…</option>
              {OFFICE_LOCATIONS.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
        </div>
        {f.officeLocation === 'Other' && <Field label="Other office location" required><Input value={f.officeOther} onChange={set('officeOther')} /></Field>}
      </section>
      <ErrorList messages={errors} />
      <div className="row">
        <Button appearance="primary" size="large" disabled={busy} onClick={submit}>{id ? 'Update and Resubmit' : 'Submit Request'}</Button>
        <Button size="large" onClick={() => nav('/my')}>Cancel</Button>
      </div>
    </div>
  );
}
