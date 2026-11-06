import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { HelpPanel } from './Help';
import { USE_MOCK } from '../api/client';

export function useTheme() {
  const [theme, setTheme] = useState<string>(() => localStorage.getItem('itsm.theme') || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('itsm.theme', theme); }, [theme]);
  return [theme, () => setTheme(theme === 'dark' ? 'light' : 'dark')] as const;
}

const agentNav = [['/', 'Dashboard'], ['/my-work', 'My work'], ['/incidents', 'Incidents'], ['/requests', 'Requests'], ['/changes', 'Changes'], ['/cmdb', 'CMDB'], ['/portal', 'Portal'], ['/profile/tokens', 'Access tokens']];
const userNav = [['/portal', 'My tickets'], ['/portal/new', 'Get help']];

export function Layout() {
  const { user, logout } = useAuth();
  const [theme, toggle] = useTheme();
  const [help, setHelp] = useState(false);
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  useEffect(() => setMenu(false), [loc.pathname]);
  const nav = user?.role === 'agent' ? (user.admin ? [...agentNav, ['/admin/mcp', 'Admin: MCP']] : agentNav) : userNav;
  return (
    <div className="shell">
      <a href="#main" className="skip">Skip to content</a>
      <header className="topbar">
        <button className="btn menu-btn" aria-expanded={menu} aria-controls="nav" onClick={() => setMenu(!menu)} aria-label="Menu">☰</button>
        <span className="brand">GetServices<span>.ai</span> ITSM{USE_MOCK && <em className="mock"> mock data</em>}</span>
        <span className="grow" />
        <button className="btn" onClick={() => setHelp(!help)} aria-pressed={help} aria-label="Help panel">? Help</button>
        <button className="btn" onClick={toggle} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>{theme === 'dark' ? '☀' : '☾'}</button>
        <span className="who">{user?.name}</span>
        <button className="btn" onClick={logout}>Sign out</button>
      </header>
      <nav id="nav" className={`side ${menu ? 'open' : ''}`} aria-label="Main">
        {nav.map(([to, label]) => <NavLink key={to} to={to} end={to === '/' || to === '/portal'}>{label}</NavLink>)}
      </nav>
      <main id="main" tabIndex={-1}><Outlet /></main>
      <HelpPanel open={help} onClose={() => setHelp(false)} topic={loc.pathname} />
    </div>
  );
}
