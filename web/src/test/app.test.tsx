import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import { App } from '../App';
import { AuthProvider } from '../auth';
import { setToken, useFreshMock } from '../api/client';

function renderAt(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
}
async function signIn(user = userEvent.setup(), email = 'agent@example.com') {
  await user.type(await screen.findByLabelText(/^email or username/i), email);
  await user.type(screen.getByLabelText(/^password/i), 'pw');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

beforeEach(() => { localStorage.clear(); setToken(null); useFreshMock(); });

test('login shows an error for bad credentials and signs in an agent', async () => {
  const user = userEvent.setup();
  renderAt('/incidents');
  await user.type(await screen.findByLabelText(/^email or username/i), 'nobody@example.com');
  await user.type(screen.getByLabelText(/^password/i), 'x');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/wrong username or password/i);
  await user.clear(screen.getByLabelText(/^email or username/i));
  await user.type(screen.getByLabelText(/^email or username/i), 'agent@example.com');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('heading', { name: /incidents/i })).toBeInTheDocument();
});

test('incident list filters by state and search', async () => {
  const user = userEvent.setup();
  renderAt('/incidents');
  await signIn(user);
  await screen.findByText('INC1001');
  const all = screen.getAllByRole('row').length;
  await user.selectOptions(screen.getByLabelText('State'), 'Resolved');
  await waitFor(() => expect(screen.getAllByRole('row').length).toBeLessThan(all));
  for (const td of screen.getAllByRole('row').slice(1)) expect(within(td).getByText('Resolved')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('State'), '');
  await user.type(screen.getByRole('searchbox'), 'vpn');
  await waitFor(() => expect(screen.getByText(/2 results/)).toBeInTheDocument());
});

test('incident form saves state, priority and assignee, and logs it in the activity', async () => {
  const user = userEvent.setup();
  renderAt('/incidents/i1');
  await signIn(user);
  await screen.findByDisplayValue('Cannot connect to VPN');
  await user.selectOptions(screen.getByLabelText(/^State/), 'Resolved');
  await user.selectOptions(screen.getByLabelText(/^Priority/), '1 - Critical');
  await user.selectOptions(screen.getByLabelText(/^Assigned to/), 'Sam Support');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Incident saved');
  await waitFor(() => expect(screen.getByText(/state → Resolved/)).toBeInTheDocument());
});

test('access tokens: create shows the token once, then it can be revoked', async () => {
  const user = userEvent.setup();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderAt('/profile/tokens');
  await signIn(user);
  await user.type(await screen.findByLabelText(/^Name/), 'Claude laptop');
  await user.click(screen.getByRole('button', { name: 'Create token' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/will not be shown again/i);
  expect(screen.getByText('itsm_pat_mock_example_token')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByText('itsm_pat_mock_example_token')).not.toBeInTheDocument();
  await user.click(await screen.findByRole('button', { name: 'Revoke Claude laptop' }));
  expect(await screen.findByText('revoked')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /add to claude/i })).toBeInTheDocument();
});
