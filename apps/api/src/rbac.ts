export type Role = 'owner' | 'builder' | 'operator' | 'auditor';
export type Perm =
  | 'tenant:manage' | 'agent:read' | 'agent:write' | 'tool:write' | 'knowledge:write'
  | 'execution:run' | 'execution:read' | 'approval:decide' | 'usage:read' | 'audit:read' | 'apikey:manage' | 'billing:manage';
const read: Perm[] = ['agent:read', 'execution:read', 'usage:read'];
export const MATRIX: Record<Role, Perm[]> = {
  owner: ['tenant:manage', 'agent:read', 'agent:write', 'tool:write', 'knowledge:write', 'execution:run', 'execution:read', 'approval:decide', 'usage:read', 'audit:read', 'apikey:manage', 'billing:manage'],
  builder: ['agent:read', 'agent:write', 'tool:write', 'knowledge:write', 'execution:run', 'execution:read', 'usage:read'],
  operator: [...read, 'execution:run', 'approval:decide'],
  auditor: [...read, 'audit:read'],
};
export const can = (role: Role, p: Perm) => MATRIX[role].includes(p);
