import { useState } from 'react';
import { Button, Field, Input } from '@fluentui/react-components';
import { api, errorText } from '../api';

export interface PickedJob {
  id: string;
  jobNumber: string;
  company: string;
  location: string;
  customerPo?: string | null;
}

/** Type the exact job number. There is no list to browse: a wrong number simply finds nothing. */
export function JobPicker({ onPick, initial = '' }: { onPick: (j: PickedJob) => void; initial?: string }) {
  const [number, setNumber] = useState(initial);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const find = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await api.get(`/api/jobs/lookup?number=${encodeURIComponent(number.trim())}`);
      if (r.job) onPick(r.job);
      else setMsg('No open job has that number. Check the number you were given.');
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Field label="Job number" hint="Type the exact job number you were given." validationMessage={msg || undefined} validationState={msg ? 'error' : 'none'}>
        <Input size="large" value={number} autoComplete="off" onChange={(_, d) => setNumber(d.value)} onKeyDown={(e) => e.key === 'Enter' && number.trim() && void find()} />
      </Field>
      <Button appearance="primary" size="large" disabled={busy || !number.trim()} onClick={find}>Find job</Button>
    </div>
  );
}
