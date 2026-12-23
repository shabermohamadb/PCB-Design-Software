/**
 * FLOZ ECA - Addresses of the views
 * In the browser every view has its own address. The desktop app has none and keeps the view in memory.
 */

export type WorkspaceTab = 'schematic' | 'pcb' | '3d' | 'simulation' | 'gerbview' | 'calculator';
export type View = 'landing' | 'login' | 'signup' | 'dashboard' | 'workspace' | 'not-found';

export interface Route {
  view: View;
  tab: WorkspaceTab;
  dialog?: 'privacy' | 'terms';
}

const TABS: WorkspaceTab[] = ['schematic', 'pcb', '3d', 'simulation', 'gerbview', 'calculator'];
const base = (import.meta.env?.BASE_URL || '/').replace(/^\.?\/*/, '/').replace(/\/+$/, '');

const hasAddresses = () => typeof window !== 'undefined' && window.location.protocol !== 'file:';

export function parsePath(path: string): Route {
  const clean = path.toLowerCase().replace(/\/+$/, '') || '/';
  const route = (view: View, extra: Partial<Route> = {}): Route => ({ view, tab: 'schematic', ...extra });
  switch (clean) {
    case '/':
    case '/landing':
      return route('landing');
    case '/login':
      return route('login');
    case '/signup':
      return route('signup');
    case '/dashboard':
    case '/projects':
      return route('dashboard');
    case '/privacy':
      return route('dashboard', { dialog: 'privacy' });
    case '/terms':
      return route('dashboard', { dialog: 'terms' });
    case '/workspace':
      return route('workspace');
  }
  const tab = clean.replace(/^\/(workspace\/)?/, '') as WorkspaceTab;
  return TABS.includes(tab) ? route('workspace', { tab }) : route('not-found');
}

export function currentRoute(): Route {
  // The desktop app starts with the user's projects, not with the product page
  if (!hasAddresses()) return { view: 'dashboard', tab: 'schematic' };
  const { pathname, hash } = window.location;
  const path = base && pathname.toLowerCase().startsWith(base.toLowerCase()) ? pathname.slice(base.length) : pathname;
  // Links of the form /#/dashboard also work, for servers that only know the start page
  const fromHash = hash.replace(/^#\/?/, '');
  return parsePath((path === '/' || path === '') && fromHash ? `/${fromHash}` : path || '/');
}

export function pathOf(route: Route): string {
  if (route.view === 'workspace') return `/workspace/${route.tab}`;
  return route.view === 'landing' ? '/' : `/${route.view}`;
}

export function showAddress(route: Route): void {
  if (!hasAddresses() || route.view === 'not-found') return;
  const target = `${base}${pathOf(route)}`;
  if (window.location.pathname !== target || window.location.hash) window.history.pushState(null, '', target);
}
