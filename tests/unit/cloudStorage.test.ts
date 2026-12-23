/** FLOZ ECA - Accounts and cloud storage against a stand-in for the account service */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  users: new Map<string, { id: string; email: string; password: string; user_metadata: object }>(),
  rows: new Map<string, Record<string, unknown>>(),
  confirmByMail: false,
  failure: null as string | null,
}));

vi.mock('../../src/services/database/supabase', () => {
  const answer = (data: unknown) => (server.failure ? { data: null, error: { message: server.failure } } : { data, error: null });
  const auth = {
    signUp: async ({ email, password, options }: any) => {
      const user = { id: `00000000-0000-4000-8000-00000000000${server.users.size + 1}`, email, password, user_metadata: options.data };
      server.users.set(email, user);
      return { data: { user, session: server.confirmByMail ? null : {} }, error: null };
    },
    signInWithPassword: async ({ email, password }: any) => {
      const user = server.users.get(email);
      return user?.password === password ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'Invalid login credentials' } };
    },
    signOut: async () => ({}),
  };
  const from = () => ({
    upsert: async (row: any) => {
      if (!/^[0-9a-f-]{36}$/.test(row.id)) return { error: { message: 'invalid input syntax for type uuid' } };
      if (![2, 4, 6, 8].includes(row.layers)) return { error: { message: 'violates check constraint' } };
      if (!server.failure) server.rows.set(row.id, structuredClone(row));
      return answer(null);
    },
    select: () => ({
      order: async () => answer([...server.rows.values()]),
      eq: (_: string, id: string) => ({ single: async () => (server.rows.has(id) ? answer(server.rows.get(id)) : { data: null, error: { message: 'no rows' } }) }),
    }),
    delete: () => ({
      eq: async (_: string, id: string) => {
        server.rows.delete(id);
        return answer(null);
      },
    }),
  });
  return { isSupabaseConfigured: () => true, supabase: { auth, from }, getSupabaseStatus: () => ({}) };
});

import { AuthService } from '../../src/services/api/auth';
import { CloudProjectService } from '../../src/services/api/cloudProjects';
import { ProjectMigrationAdapter } from '../../src/services/storage/migrationAdapter';
import { createDemoProject } from '../../src/examples/demoProject';

describe('Accounts and cloud storage', () => {
  beforeEach(() => {
    const stored: Record<string, string> = {};
    (globalThis as any).localStorage = { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => void (stored[k] = v), removeItem: (k: string) => delete stored[k] };
    server.users.clear();
    server.rows.clear();
    server.failure = null;
    server.confirmByMail = false;
    AuthService.loginAsGuest();
  });

  it('signs up, out and in again, and tells listeners', async () => {
    const seen: boolean[] = [];
    const stop = AuthService.subscribe((u) => seen.push(u.isGuest));
    const user = await AuthService.signUp('Engineer@Circuit.io', 'secret-1', 'Engineer');
    expect(user).toMatchObject({ email: 'engineer@circuit.io', name: 'Engineer', isGuest: false });
    await AuthService.logout();
    expect(AuthService.isGuest()).toBe(true);
    await expect(AuthService.login('engineer@circuit.io', 'wrong')).rejects.toThrow(/invalid login/i);
    expect(AuthService.isGuest()).toBe(true);
    await AuthService.login('engineer@circuit.io', 'secret-1');
    expect(AuthService.isAuthenticated()).toBe(true);
    stop();
    expect(seen).toEqual([false, true, false]);
  });

  it('does not sign in before the address is confirmed', async () => {
    server.confirmByMail = true;
    await expect(AuthService.signUp('new@circuit.io', 'secret-1')).rejects.toThrow(/confirmation email/i);
    expect(AuthService.isGuest()).toBe(true);
  });

  it('saves, lists, loads and deletes a whole project', async () => {
    await AuthService.signUp('engineer@circuit.io', 'secret-1');
    const project = createDemoProject();
    await CloudProjectService.saveProject(project);
    await CloudProjectService.saveProject(project);
    const listed = await CloudProjectService.listProjects();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: project.metadata.name, partsCount: project.pcb.footprints.length });
    const loaded = await CloudProjectService.loadProject(listed[0].id);
    expect(loaded.pcb.tracks).toEqual(project.pcb.tracks);
    // Reading a project fills in lists that older ones do not have
    expect(loaded).toEqual(ProjectMigrationAdapter.migrate(JSON.parse(JSON.stringify(project))));
    await CloudProjectService.deleteProject(listed[0].id);
    expect(await CloudProjectService.listProjects()).toEqual([]);
  });

  it('reports a failure instead of claiming success', async () => {
    await AuthService.signUp('engineer@circuit.io', 'secret-1');
    server.failure = 'connection lost';
    await expect(CloudProjectService.saveProject(createDemoProject())).rejects.toThrow(/connection lost/);
    await expect(CloudProjectService.listProjects()).rejects.toThrow(/connection lost/);
  });
});
