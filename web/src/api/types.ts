export type Role = 'agent' | 'user';
export interface User { id: string; name: string; email: string; role: Role; teams: string[] }
export interface Team { id: string; name: string }
export interface Comment { id: string; author: string; body: string; created_at: string; kind: 'comment' | 'system' }
export interface Incident {
  id: string; number: string; short_description: string; description: string;
  state: string; priority: string; caller: string; assigned_to: string | null; team: string | null;
  ci: string | null; created_at: string; updated_at: string; comments?: Comment[];
}
export interface ServiceRequest {
  id: string; number: string; short_description: string; description: string;
  state: string; priority: string; requested_by: string; assigned_to: string | null; team: string | null;
  created_at: string; updated_at: string;
}
export interface Change {
  id: string; number: string; short_description: string; description: string; state: string;
  risk: string; type: string; requested_by: string; planned_start: string; planned_end: string; created_at: string;
}
export interface CI { id: string; name: string; class: string; status: string; owner: string; environment: string; description: string; related?: string[] }
export interface ListResult<T> { items: T[]; total: number }
export interface Summary { by_status: Record<string, number>; by_priority: Record<string, number>; total_open: number }
export interface LoginResult { token: string; user: User }

export const INCIDENT_STATES = ['New', 'In Progress', 'On Hold', 'Resolved', 'Closed'];
export const REQUEST_STATES = ['New', 'Approved', 'In Progress', 'Fulfilled', 'Closed'];
export const PRIORITIES = ['1 - Critical', '2 - High', '3 - Medium', '4 - Low'];
export const isOpen = (s: string) => !['Resolved', 'Closed', 'Fulfilled'].includes(s);
