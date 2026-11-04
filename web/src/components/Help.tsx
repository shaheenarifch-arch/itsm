import { useId, useState, type ReactNode } from 'react';

export const GUIDE_URL = 'https://itsm.getservices.ai/docs/user-guide';

/** Small "?" button that toggles an inline help text. */
export function Help({ text, label = 'Help' }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="help">
      <button type="button" className="help-btn" aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => setOpen(!open)}>?</button>
      {open && <span id={id} role="note" className="help-text">{text}</span>}
    </span>
  );
}

export function Section({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <fieldset className="section">
      <legend>{title} <Help text={help} label={`Help: ${title}`} /></legend>
      {children}
    </fieldset>
  );
}

export function Field({ label, help, children }: { label: string; help: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label> <Help text={help} label={`Help: ${label}`} />
      {children(id)}
    </div>
  );
}

export function HelpPanel({ open, onClose, topic }: { open: boolean; onClose: () => void; topic: string }) {
  if (!open) return null;
  return (
    <aside className="help-panel" aria-label="Help panel">
      <div className="row"><h2>Help</h2><button className="btn" onClick={onClose} aria-label="Close help">✕</button></div>
      <p>Look for the <b>?</b> buttons next to sections and fields for help on that part of the page.</p>
      <p><b>You are on:</b> {topic}</p>
      <ul>
        <li><a href={`${GUIDE_URL}`} target="_blank" rel="noreferrer">User guide</a></li>
        <li><a href={`${GUIDE_URL}#incidents`} target="_blank" rel="noreferrer">Working with incidents</a></li>
        <li><a href={`${GUIDE_URL}#requests`} target="_blank" rel="noreferrer">Requests and the portal</a></li>
        <li><a href={`${GUIDE_URL}#shortcuts`} target="_blank" rel="noreferrer">Keyboard shortcuts</a></li>
      </ul>
      <p>Need a person? <a href="mailto:agents@getservices.ai">agents@getservices.ai</a></p>
    </aside>
  );
}
