/**
 * FLOZ ECA - Accounts
 * Accounts exist only where a Supabase project is configured. Without one, or without signing in,
 * the program is used as a guest with every feature except cloud storage.
 */

import { supabase, isSupabaseConfigured } from '../database/supabase';

export interface User {
  id: string;
  email: string;
  name: string;
  isGuest: boolean;
  createdAt: number;
  avatarUrl?: string;
}

const STORAGE_KEY = 'floz_auth_user_v1';

const NO_ACCOUNTS = 'This installation has no account service. Continue without an account: everything except cloud storage works.';

export class AuthService {
  private static currentUser: User | null = null;
  private static listeners: Array<(user: User) => void> = [];
  private static initialized: boolean = false;

  /**
   * Initializes the authentication provider and syncs Supabase session state.
   */
  public static async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    // 1. If Supabase is active, listen for live auth changes
    if (isSupabaseConfigured() && supabase) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
          const user = this.mapSupabaseUser(session.user);
          this.currentUser = user;
          this.persist(user);
          this.notify(user);
        } else if (!this.getUser().isGuest) {
          // The session has expired since the last visit
          this.loginAsGuest();
        }

        supabase.auth.onAuthStateChange((_event, session) => {
          if (session?.user) {
            const user = this.mapSupabaseUser(session.user);
            this.currentUser = user;
            this.persist(user);
            this.notify(user);
          } else if (this.currentUser && !this.currentUser.isGuest) {
            this.loginAsGuest();
          }
        });
      } catch (err) {
        console.warn('Supabase auth initialization warning:', err);
      }
    }
  }

  /**
   * Retrieves active user session from memory or cached storage, defaulting to Guest.
   */
  public static getUser(): User {
    if (this.currentUser) {
      return this.currentUser;
    }

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const user: User = JSON.parse(saved);
        // Without an account service a stored account cannot be a real one
        if (user?.id && (user.isGuest || isSupabaseConfigured())) {
          this.currentUser = user;
          return user;
        }
      }
    } catch (err) {
      console.warn('The stored session is unreadable; continuing as guest:', err);
    }

    // Default to Guest user session
    const guestUser: User = {
      id: `guest_${Date.now()}`,
      email: '',
      name: 'Guest',
      isGuest: true,
      createdAt: Date.now(),
    };
    this.currentUser = guestUser;
    this.persist(guestUser);
    return guestUser;
  }

  public static isGuest(): boolean {
    return this.getUser().isGuest;
  }

  public static isAuthenticated(): boolean {
    return !this.getUser().isGuest;
  }

  public static isCloudEnabled(): boolean {
    return isSupabaseConfigured();
  }

  /**
   * Signs in with an email address and password.
   */
  public static async login(email: string, password?: string): Promise<User> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Please provide a valid email address.');
    }

    // Live Supabase Authentication
    if (isSupabaseConfigured() && supabase) {
      if (!password) {
        throw new Error('Password is required for account login.');
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (error) {
        throw new Error(error.message);
      }

      if (data?.user) {
        const authenticatedUser = this.mapSupabaseUser(data.user);
        this.currentUser = authenticatedUser;
        this.persist(authenticatedUser);
        this.notify(authenticatedUser);
        return authenticatedUser;
      }
    }

    throw new Error(NO_ACCOUNTS);
  }

  /**
   * Registers a new account.
   */
  public static async signUp(email: string, password: string, name?: string): Promise<User> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Please enter a valid email address.');
    }
    if (!password || password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    // Live Supabase Registration
    if (isSupabaseConfigured() && supabase) {
      const displayName = name?.trim() || cleanEmail.split('@')[0];
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            name: displayName,
          },
        },
      });

      if (error) {
        throw new Error(error.message);
      }

      if (data?.user) {
        // Without a session the address still has to be confirmed, so nobody is signed in yet
        if (!data.session) throw new Error('Your account was created. Open the link in the confirmation email, then sign in.');
        const newUser = this.mapSupabaseUser(data.user, displayName);
        this.currentUser = newUser;
        this.persist(newUser);
        this.notify(newUser);
        return newUser;
      }
    }

    throw new Error(NO_ACCOUNTS);
  }

  /**
   * Switches or resets to guest mode.
   */
  public static loginAsGuest(): User {
    const guestUser: User = {
      id: `guest_${Date.now()}`,
      email: '',
      name: 'Guest',
      isGuest: true,
      createdAt: Date.now(),
    };

    this.currentUser = guestUser;
    this.persist(guestUser);
    this.notify(guestUser);
    return guestUser;
  }

  /**
   * Signs in user using OAuth (Google or GitHub) via Supabase.
   */
  public static async loginWithOAuth(provider: 'google' | 'github'): Promise<User | null> {
    if (isSupabaseConfigured() && supabase) {
      const redirectUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: redirectUrl,
        },
      });

      if (error) {
        throw new Error(error.message);
      }

      return this.currentUser;
    }

    throw new Error(NO_ACCOUNTS);
  }

  /**
   * Signs out the user from Supabase and returns to Guest mode.
   */
  public static async logout(): Promise<void> {
    if (isSupabaseConfigured() && supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn('Error during Supabase signout:', err);
      }
    }
    this.loginAsGuest();
  }

  public static subscribe(listener: (user: User) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private static mapSupabaseUser(sbUser: any, fallbackName?: string): User {
    const metadata = sbUser.user_metadata || {};
    const name = metadata.name || fallbackName || sbUser.email?.split('@')[0] || 'FloZ Engineer';
    return {
      id: sbUser.id,
      email: sbUser.email || '',
      name,
      avatarUrl: metadata.avatar_url,
      isGuest: false,
      createdAt: sbUser.created_at ? new Date(sbUser.created_at).getTime() : Date.now(),
    };
  }

  private static persist(user: User): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    } catch (err) {
      console.warn('The session cannot be remembered on this device:', err);
    }
  }

  private static notify(user: User): void {
    this.listeners.forEach((l) => {
      try {
        l(user);
      } catch (err) {
        console.error('Error in an account listener:', err);
      }
    });
  }
}

// Auto-initialize background listener
AuthService.init().catch((err) => console.warn('The account service could not be reached:', err));
