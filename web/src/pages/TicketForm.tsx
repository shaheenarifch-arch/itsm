import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { Comment, Incident, ListResult, ServiceRequest, Team, User } from '../api/types';
import { INCIDENT_STATES, PRIORITIES, REQUEST_STATES } from '../api/types';
import { Field, Section } from '../components/Help';

type Kind = 'incidents' | 'requests';
type T = Incident & ServiceRequest;

export function TicketForm({ kind }: { kind: Kind }) {
  const { id } = useParams();
  const nav = useNavigate();
  const isNew = !id;
  const label = kind === 'incidents' ? 'Incident' : 'Request';
  const states = kind === 'incidents' ? INCIDENT_STATES : REQUEST_STATES;
  const [f, setF] = useState<Partial<T>>({ state: 'New', priority: '3 - Medium', short_description: '', description: '', assigned_to: null, team: null });
  const [comments, setComments] = useState<Comment[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loaded, setLoaded] = useState(isNew);

  useEffect(() => {
    api.get<ListResult<User>>('/api/users').then((r) => setUsers(r.items.filter((u) => u.role === 'agent'))).catch(() => {});
    api.get<ListResult<Team>>('/api/teams').then((r) => setTeams(r.items)).catch(() => {});
    if (id) api.get<T>(`/api/${kind}/${id}`).then((t) => { setF(t); setComments(t.comments || []); setLoaded(true); }).catch((e) => setErr(e.message));
  }, [kind, id]);

  const set = (k: keyof T, v: string) => setF((p) => ({ ...p, [k]: v === '' && (k === 'assigned_to' || k === 'team') ? null : v }));

  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setMsg('');
    try {
      if (isNew) {
        const c = await api.post<T>(`/api/${kind}`, { short_description: f.short_description, description: f.description, priority: f.priority });
        nav(`/${kind}/${c.id}`, { replace: true });
      } else {
        const body = { short_description: f.short_description, description: f.description, state: f.state, priority: f.priority, assigned_to: f.assigned_to, team: f.team };
        const t = await api.patch<T>(`/api/${kind}/${id}`, body);
        setF(t); setComments(t.comments || comments); setMsg(`${label} saved.`);
        if (kind === 'incidents') api.get<T>(`/api/incidents/${id}`).then((x) => setComments(x.comments || []));
      }
    } catch (x: any) { setErr(x.message); }
  };

  const addComment = async () => {
    if (!note.trim()) return;
    try {
      await api.post(`/api/incidents/${id}/comments`, { body: note });
      setNote('');
      setComments((await api.get<T>(`/api/incidents/${id}`)).comments || []);
    } catch (x: any) { setErr(x.message); }
  };

  if (!loaded && !err) return <p aria-busy="true">Loading…</p>;
  return (
    <div>
      <p><Link to={`/${kind}`}>← {label}s</Link></p>
      <h1>{isNew ? `New ${label.toLowerCase()}` : `${f.number}`}</h1>
      <form onSubmit={save} aria-label={`${label} form`}>
        <Section title="What happened" help="Describe the problem or need in plain words.">
          <Field label="Short description" help="One line, like an email subject.">
            {(i) => <input id={i} value={f.short_description || ''} onChange={(e) => set('short_description', e.target.value)} required maxLength={160} />}
          </Field>
          <Field label="Description" help="Details: what you saw, when it started, what you tried.">
            {(i) => <textarea id={i} rows={5} value={f.description || ''} onChange={(e) => set('description', e.target.value)} />}
          </Field>
        </Section>
        <Section title="Status and priority" help="Where the ticket is in its life and how urgent it is.">
          {!isNew && <Field label="State" help="Move the ticket forward as work progresses. Resolve it when fixed.">
            {(i) => <select id={i} value={f.state} onChange={(e) => set('state', e.target.value)}>{states.map((s) => <option key={s}>{s}</option>)}</select>}
          </Field>}
          <Field label="Priority" help="1 is critical (business stopped), 4 is low (can wait).">
            {(i) => <select id={i} value={f.priority} onChange={(e) => set('priority', e.target.value)}>{PRIORITIES.map((s) => <option key={s}>{s}</option>)}</select>}
          </Field>
        </Section>
        {!isNew && (
          <Section title="Assignment" help="Who is working on this ticket and which team owns it.">
            <Field label="Assigned to" help="The person responsible right now. Leave empty for the team queue.">
              {(i) => <select id={i} value={f.assigned_to || ''} onChange={(e) => set('assigned_to', e.target.value)}><option value="">Unassigned</option>{users.map((u) => <option key={u.id}>{u.name}</option>)}</select>}
            </Field>
            <Field label="Team" help="The group that owns the ticket.">
              {(i) => <select id={i} value={f.team || ''} onChange={(e) => set('team', e.target.value)}><option value="">No team</option>{teams.map((t) => <option key={t.id}>{t.name}</option>)}</select>}
            </Field>
          </Section>
        )}
        {err && <p role="alert" className="error">{err}</p>}
        {msg && <p role="status" className="ok">{msg}</p>}
        <button className="btn primary">{isNew ? 'Create' : 'Save'}</button>
      </form>

      {!isNew && kind === 'incidents' && (
        <Section title="Activity" help="Comments and automatic updates, oldest first. Add a comment to keep everyone informed.">
          <ol className="activity">
            {comments.map((c) => (
              <li key={c.id} className={c.kind}><b>{c.author}</b> <time className="muted">{new Date(c.created_at).toLocaleString()}</time><p>{c.kind === 'system' ? `Changed ${c.body}` : c.body}</p></li>))}
          </ol>
          <Field label="Add comment" help="Visible to everyone who can see this ticket.">
            {(i) => <textarea id={i} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <button type="button" className="btn" onClick={addComment}>Add comment</button>
        </Section>
      )}
    </div>
  );
}
