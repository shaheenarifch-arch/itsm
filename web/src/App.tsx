import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { ChangeList, CmdbList, IncidentList, MyWork, RequestList } from './pages/lists';
import { ChangeDetail, CiDetail } from './pages/details';
import { TicketForm } from './pages/TicketForm';
import { Portal, PortalNew } from './pages/Portal';
import { AccessTokens } from './pages/AccessTokens';
import { AdminMcp } from './pages/AdminMcp';

function Guard({ agent, admin }: { agent?: boolean; admin?: boolean }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <p aria-busy="true" style={{ padding: 24 }}>Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (agent && user.role !== 'agent') return <Navigate to="/portal" replace />;
  if (admin && !user.admin) return <Navigate to="/" replace />;
  return <Outlet />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Guard />}>
        <Route element={<Layout />}>
          <Route path="/portal" element={<Portal />} />
          <Route path="/portal/new" element={<PortalNew />} />
          <Route element={<Guard agent />}>
            <Route path="/profile/tokens" element={<AccessTokens />} />
            <Route path="/integrations/mcp" element={<McpAdmin />} />
            <Route path="/" element={<Dashboard />} />
            <Route path="/my-work" element={<MyWork />} />
            <Route path="/incidents" element={<IncidentList />} />
            <Route path="/incidents/new" element={<TicketForm kind="incidents" />} />
            <Route path="/incidents/:id" element={<TicketForm kind="incidents" />} />
            <Route path="/requests" element={<RequestList />} />
            <Route path="/requests/new" element={<TicketForm kind="requests" />} />
            <Route path="/requests/:id" element={<TicketForm kind="requests" />} />
            <Route path="/changes" element={<ChangeList />} />
            <Route path="/changes/:id" element={<ChangeDetail />} />
            <Route path="/cmdb" element={<CmdbList />} />
            <Route path="/cmdb/:id" element={<CiDetail />} />
            <Route path="/profile/tokens" element={<AccessTokens />} />
            <Route element={<Guard admin />}>
              <Route path="/admin/mcp" element={<AdminMcp />} />
            </Route>
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
