import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api/client';
import type { ListResult } from '../api/types';
import { Help } from './Help';

export interface Column<T> { key: string; label: string; sortable?: boolean; render?: (r: T) => ReactNode }
export interface FilterDef { key: string; label: string; options: { value: string; label: string }[] }

interface Props<T> {
  name: string; title: string; path: string; help: string;
  columns: Column<T>[]; filters?: FilterDef[]; rowLink: (r: T) => string; newLink?: string; defaultSort?: string;
}

export function ListView<T extends { id: string }>({ name, title, path, help, columns, filters = [], rowLink, newLink, defaultSort }: Props<T>) {
  const [sp, setSp] = useSearchParams();
  const [data, setData] = useState<ListResult<T> | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Record<string, string>>(() => JSON.parse(localStorage.getItem(`itsm.saved.${name}`) || '{}'));
  const q = sp.get('q') || '';
  const sort = sp.get('sort') || defaultSort || '';
  const order = sp.get('order') || 'asc';
  const apiQuery = qs({ q, sort, order, ...Object.fromEntries(filters.map((f) => [f.key, sp.get(f.key) || undefined])) });

  useEffect(() => {
    let live = true;
    setError('');
    api.get<ListResult<T>>(`${path}${apiQuery}`).then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [path, apiQuery]);

  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true }); };
  const toggleSort = (k: string) => { const n = new URLSearchParams(sp); n.set('sort', k); n.set('order', sort === k && order === 'asc' ? 'desc' : 'asc'); setSp(n, { replace: true }); };
  const persist = (s: Record<string, string>) => { setSaved(s); localStorage.setItem(`itsm.saved.${name}`, JSON.stringify(s)); };
  const saveFilter = () => {
    const label = window.prompt('Name for this filter');
    if (label) persist({ ...saved, [label]: sp.toString() });
  };

  return (
    <div>
      <div className="row page-head">
        <h1>{title} <Help text={help} label={`Help: ${title}`} /></h1>
        {newLink && <Link className="btn primary" to={newLink}>New</Link>}
      </div>
      <form className="toolbar" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="sr" htmlFor={`${name}-q`}>Search {title}</label>
        <input id={`${name}-q`} type="search" placeholder="Search…" value={q} onChange={(e) => set('q', e.target.value)} />
        {filters.map((f) => (
          <label key={f.key} className="inline">{f.label}
            <select aria-label={f.label} value={sp.get(f.key) || ''} onChange={(e) => set(f.key, e.target.value)}>
              <option value="">All</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        ))}
        <label className="inline">Saved
          <select aria-label="Saved filters" value="" onChange={(e) => e.target.value && setSp(new URLSearchParams(saved[e.target.value]))}>
            <option value="">Choose…</option>
            {Object.keys(saved).map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        <button type="button" className="btn" onClick={saveFilter}>Save filter</button>
        {sp.toString() && <button type="button" className="btn" onClick={() => setSp({})}>Clear</button>}
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {!data && !error && <p aria-busy="true">Loading…</p>}
      {data && (
        <>
          <p className="muted" aria-live="polite">{data.total} result{data.total === 1 ? '' : 's'}</p>
          <div className="table-wrap">
            <table>
              <caption className="sr">{title}</caption>
              <thead><tr>{columns.map((c) => (
                <th key={c.key} scope="col" aria-sort={sort === c.key ? (order === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {c.sortable ? <button className="link-btn" onClick={() => toggleSort(c.key)}>{c.label}{sort === c.key ? (order === 'asc' ? ' ▲' : ' ▼') : ''}</button> : c.label}
                </th>))}</tr></thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>{columns.map((c, i) => (
                    <td key={c.key} data-label={c.label}>{i === 0 ? <Link to={rowLink(r)}>{c.render ? c.render(r) : String((r as any)[c.key])}</Link> : c.render ? c.render(r) : String((r as any)[c.key] ?? '—')}</td>))}</tr>))}
                {data.items.length === 0 && <tr><td colSpan={columns.length}>Nothing matches. Try clearing the filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
