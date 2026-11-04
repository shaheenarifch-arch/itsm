import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { Change, CI } from '../api/types';
import { Section } from '../components/Help';
import { Badge } from '../components/Badge';

function useItem<T>(path: string) {
  const [item, setItem] = useState<T | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.get<T>(path).then(setItem).catch((e) => setErr(e.message)); }, [path]);
  return { item, err };
}
const Row = ({ k, children }: { k: string; children: ReactNode }) => <><dt>{k}</dt><dd>{children}</dd></>;

export function ChangeDetail() {
  const { id } = useParams();
  const { item: c, err } = useItem<Change>(`/api/changes/${id}`);
  if (err) return <p role="alert" className="error">{err}</p>;
  if (!c) return <p aria-busy="true">Loading…</p>;
  return (
    <div>
      <p><Link to="/changes">← Changes</Link></p>
      <h1>{c.number}: {c.short_description}</h1>
      <Section title="Overview" help="Key facts about this change. Editing changes is not available yet.">
        <dl><Row k="State"><Badge value={c.state} /></Row><Row k="Type">{c.type}</Row><Row k="Risk">{c.risk}</Row><Row k="Requested by">{c.requested_by}</Row></dl>
      </Section>
      <Section title="Schedule" help="When the change is planned to start and end.">
        <dl><Row k="Start">{new Date(c.planned_start).toLocaleString()}</Row><Row k="End">{new Date(c.planned_end).toLocaleString()}</Row></dl>
      </Section>
      <Section title="Description" help="What will change and how it can be rolled back."><p>{c.description}</p></Section>
    </div>
  );
}

export function CiDetail() {
  const { id } = useParams();
  const { item: c, err } = useItem<CI>(`/api/cis/${id}`);
  if (err) return <p role="alert" className="error">{err}</p>;
  if (!c) return <p aria-busy="true">Loading…</p>;
  return (
    <div>
      <p><Link to="/cmdb">← CMDB</Link></p>
      <h1>{c.name}</h1>
      <Section title="Details" help="What this configuration item is and who owns it.">
        <dl><Row k="Class">{c.class}</Row><Row k="Status">{c.status}</Row><Row k="Owner">{c.owner}</Row><Row k="Environment">{c.environment}</Row><Row k="Description">{c.description}</Row></dl>
      </Section>
      <Section title="Related CIs" help="Items that depend on or support this one.">
        {c.related?.length ? <ul className="plain">{c.related.map((r) => <li key={r}><Link to={`/cmdb/${r}`}>{r}</Link></li>)}</ul> : <p className="muted">None recorded.</p>}
      </Section>
    </div>
  );
}
