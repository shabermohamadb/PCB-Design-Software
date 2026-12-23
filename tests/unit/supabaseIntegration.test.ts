/**
 * FLOZ ECA - Accounts and cloud storage in an installation without an account service
 * The same services against an account service are tested in cloudStorage.test.ts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { isSupabaseConfigured, getSupabaseStatus } from '../../src/lib/supabase';
import { AuthService } from '../../src/core/auth';
import { CloudProjectService } from '../../src/core/cloudProjects';
import { createBlankProject } from '../../src/examples/demoProject';

describe('Supabase Integration & Cloud Architecture', () => {
  let mockStorage: Record<string, string> = {};

  beforeEach(() => {
    mockStorage = {};
    (global as any).localStorage = {
      getItem: (key: string) => mockStorage[key] || null,
      setItem: (key: string, val: string) => {
        mockStorage[key] = val;
      },
      removeItem: (key: string) => {
        delete mockStorage[key];
      },
      clear: () => {
        mockStorage = {};
      },
    };
    AuthService.loginAsGuest();
  });

  describe('1. Supabase Client & Configuration Diagnostics', () => {
    it('accurately identifies whether valid Supabase credentials are provided', () => {
      // In default development without real credentials, isSupabaseConfigured should be false
      const configured = isSupabaseConfigured();
      expect(typeof configured).toBe('boolean');

      const status = getSupabaseStatus();
      expect(status).toHaveProperty('configured');
      expect(status).toHaveProperty('url');
      expect(status).toHaveProperty('hasKey');
    });

    it('reports cloud status via AuthService without crashing', () => {
      const isCloud = AuthService.isCloudEnabled();
      expect(typeof isCloud).toBe('boolean');
    });
  });

  describe('2. Authentication Lifecycle with Hybrid Fallback', () => {
    it('initializes to a valid guest user session by default', () => {
      const user = AuthService.getUser();
      expect(user).toBeDefined();
      expect(user.isGuest).toBe(true);
      expect(user.email).toBe('');
      expect(AuthService.isGuest()).toBe(true);
      expect(AuthService.isAuthenticated()).toBe(false);
    });

    it('validates email format on login', async () => {
      await expect(AuthService.login('not-an-email')).rejects.toThrow(/valid email/i);
      await expect(AuthService.login('')).rejects.toThrow(/valid email/i);
    });

    it('validates email and password length on sign up', async () => {
      await expect(AuthService.signUp('test@floz.dev', '123')).rejects.toThrow(/at least 6 characters/i);
      await expect(AuthService.signUp('invalid-email', '12345678')).rejects.toThrow(/valid email/i);
    });

    it('says so when there is no account service, and stays a guest', async () => {
      expect(isSupabaseConfigured()).toBe(false);
      await expect(AuthService.signUp('engineer@circuit.io', 'SuperPassword123!', 'Circuit Engineer')).rejects.toThrow(/no account service/i);
      await expect(AuthService.login('engineer@circuit.io', 'SuperPassword123!')).rejects.toThrow(/no account service/i);
      expect(AuthService.isGuest()).toBe(true);
    });
  });

  describe('3. Cloud storage without an account', () => {
    it('lists nothing and refuses to pretend that a project was saved', async () => {
      expect(CloudProjectService.isAvailable()).toBe(false);
      expect(await CloudProjectService.listProjects()).toEqual([]);
      await expect(CloudProjectService.saveProject(createBlankProject('Board'))).rejects.toThrow(/sign in/i);
      await expect(CloudProjectService.loadProject('x')).rejects.toThrow(/sign in/i);
      await expect(CloudProjectService.deleteProject('x')).rejects.toThrow(/sign in/i);
    });
  });
});
