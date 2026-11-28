'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { SurfaceEvent, SurfaceSnapshot } from '../core/types';
import { validateSnapshot } from '../a2ui/adapter';
import { ApiError, fetchSurfaces, mutationHeaders, request } from './api';
import { cache } from './cache';
import { useServiceWorker, usePushNotifications } from './use-pwa';
import { createReconcileQueue, shouldReconcileEvent, sortSurfaces } from './sync';
export type Tab = 'home' | 'workspace' | 'notifications' | 'settings';
export function useWorkspace() {
  const [auth, setAuth] = useState<'checking' | 'login' | 'ready'>('checking');
  const [verified, setVerified] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [surfaces, setSurfaces] = useState<SurfaceSnapshot[]>([]);
  const surfacesRef = useRef<SurfaceSnapshot[]>([]);
  const [tab, setTab] = useState<Tab>('home');
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('All');
  const [online, setOnline] = useState(false);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const update = useServiceWorker();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const { pushEnabled, pushAvailable, togglePush } = usePushNotifications(auth, setBusy, setError);
  const active = surfaces.find((surface) => surface.id === selected);
  const serial = useRef(createReconcileQueue());
  const generation = useRef(0);
  const publish = useCallback((next: SurfaceSnapshot[]) => {
    surfacesRef.current = next;
    setSurfaces(next);
  }, []);
  const clearPrivate = useCallback(async () => {
    generation.current++;
    setVerified(false);
    publish([]);
    setSelected(null);
    setSyncedAt(null);
    try {
      await cache.revoke();
    } catch {
      /* Storage may be unavailable; still clear in-memory state. */
    }
    try {
      localStorage.setItem('memora-logout-event', crypto.randomUUID());
    } catch {
      /* Storage may be disabled. */
    }
  }, [publish]);
  const reconcile = useCallback(() => {
    const currentGeneration = generation.current;
    return serial.current(async () => {
      if (currentGeneration !== generation.current) return;
      let cacheGeneration: string | undefined;
      try {
        cacheGeneration = await cache.generation();
      } catch {
        /* Online-only operation. */
      }
      try {
        const next = await fetchSurfaces(surfacesRef.current);
        if (currentGeneration !== generation.current) return;
        if (cacheGeneration !== undefined) {
          try {
            const committed = await cache.commit(next, cacheGeneration);
            if (!committed) {
              generation.current++;
              publish([]);
              setSelected(null);
              setAuth('login');
              return;
            }
          } catch {
            setNotice('Your browser could not save an offline copy.');
          }
        }
        if (currentGeneration !== generation.current) return;
        publish(next);
        setOnline(true);
        setSyncedAt(new Date().toISOString());
        setError('');
      } catch (cause) {
        if (currentGeneration !== generation.current) return;
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
          await clearPrivate();
          setAuth('login');
          setError('Your session has ended. Please sign in again.');
        } else {
          setOnline(false);
          setError('Could not sync. Showing your last saved workspace.');
        }
      }
    });
  }, [clearPrivate, publish]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'memora-logout-event') return;
      generation.current++;
      publish([]);
      setSelected(null);
      setSyncedAt(null);
      setVerified(false);
      setAuth('login');
      setError('Signed out in another tab.');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [publish]);
  useEffect(() => {
    const savedTheme = localStorage.getItem('memora-theme');
    if (savedTheme === 'dark') setTheme('dark');
    const target = new URLSearchParams(location.search).get('surface');
    if (target) {
      setSelected(target);
      setTab('workspace');
    }
    let alive = true;
    const startupGeneration = generation.current;
    const stillCurrent = () => alive && startupGeneration === generation.current;
    (async () => {
      const sessionResult = request<{ authenticated: boolean }>('/api/auth/session').then(
        (session) => ({ session }),
        () => ({ session: null }),
      );
      let restored = false;
      try {
        const cacheGeneration = await cache.generation();
        if (await cache.trusted()) {
          const cached = (await cache.read()).map(validateSnapshot);
          const lastSynced = await cache.lastSynced();
          if (stillCurrent() && cacheGeneration === (await cache.generation())) {
            publish(cached);
            setSyncedAt(lastSynced);
            setAuth('ready');
            setError('Checking your session. Showing your last saved workspace.');
            restored = true;
          }
        }
      } catch {
        /* Missing or evicted cache leaves the sign-in path available. */
      }
      const { session } = await sessionResult;
      if (!stillCurrent()) return;
      if (!session) {
        if (restored) setError('Offline. Showing your last saved workspace.');
        else {
          setAuth('login');
          setError('Connect to sign in to your workspace.');
        }
        return;
      }
      if (!session.authenticated) {
        await clearPrivate();
        setAuth('login');
        return;
      }
      setVerified(true);
      setAuth('ready');
      void reconcile();
    })();
    if ('storage' in navigator && navigator.storage.persist)
      void navigator.storage.persist().catch(() => {});
    return () => {
      alive = false;
    };
  }, [clearPrivate, publish, reconcile]);
  useEffect(() => {
    if (!editing && !deleting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEditing(false);
        setDeleting(false);
      }
      if (event.key === 'Tab') {
        const modal = document.querySelector<HTMLElement>('[aria-modal="true"]');
        const focusable = modal?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input, textarea, select, [tabindex="0"]',
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [editing, deleting]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('memora-theme', theme);
  }, [theme]);
  useEffect(() => {
    if (auth !== 'ready' || !verified) return;
    const resume = () => {
      if (document.visibilityState === 'visible') void reconcile();
    };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    const events = new EventSource('/api/v1/events');
    events.onopen = () => {
      void reconcile();
    };
    events.addEventListener('reconcile', () => {
      void reconcile();
    });
    events.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as SurfaceEvent;
        if (shouldReconcileEvent(data, surfacesRef.current)) void reconcile();
      } catch {
        void reconcile();
      }
    };
    events.onerror = () => {
      setOnline(false);
      void reconcile();
    };
    return () => {
      events.close();
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [auth, verified, reconcile]);
  useEffect(() => {
    if (auth !== 'ready' || verified) return;
    const resume = async () => {
      if (document.visibilityState !== 'visible') return;
      const currentGeneration = generation.current;
      try {
        const session = await request<{ authenticated: boolean }>('/api/auth/session');
        if (currentGeneration !== generation.current) return;
        if (!session.authenticated) {
          await clearPrivate();
          setAuth('login');
          return;
        }
        setVerified(true);
        void reconcile();
      } catch {
        /* Continue showing the explicitly stale offline cache. */
      }
    };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [auth, verified, clearPrivate, reconcile]);
  async function login(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) });
      setPassword('');
      setVerified(true);
      setAuth('ready');
      await reconcile();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    setBusy(true);
    await clearPrivate();
    setAuth('login');
    let failed = false;
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {
      failed = true;
    }
    setError(
      failed
        ? 'Offline data was cleared, but the server session could not be ended. Connect and sign out again.'
        : '',
    );
    setBusy(false);
  }
  async function patch(surface: SurfaceSnapshot, changes: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      await request(`/api/v1/surfaces/${encodeURIComponent(surface.id)}`, {
        method: 'PATCH',
        headers: mutationHeaders(),
        body: JSON.stringify({ expectedRevision: surface.revision, ...changes }),
      });
      setEditing(false);
      await reconcile();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save changes.');
    } finally {
      setBusy(false);
    }
  }
  async function remove(surface: SurfaceSnapshot) {
    setBusy(true);
    try {
      await request(`/api/v1/surfaces/${encodeURIComponent(surface.id)}`, {
        method: 'DELETE',
        headers: { ...mutationHeaders(), 'If-Match': String(surface.revision) },
      });
      setDeleting(false);
      setSelected(null);
      await reconcile();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete.');
    } finally {
      setBusy(false);
    }
  }
  const go = (next: Tab) => {
    setTab(next);
    setSelected(null);
    setEditing(false);
    setError('');
  };
  const open = (surface: SurfaceSnapshot) => {
    setSelected(surface.id);
    setTab('workspace');
    setEditing(false);
  };
  const allTags = Array.from(new Set(surfaces.flatMap((surface) => surface.tags))).sort();
  const filtered = sortSurfaces(surfaces).filter(
    (surface) =>
      (tag === 'All' || surface.tags.includes(tag)) &&
      `${surface.name} ${surface.description} ${surface.tags.join(' ')}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return {
    auth,
    password,
    setPassword,
    busy,
    surfaces,
    tab,
    selected,
    setSelected,
    query,
    setQuery,
    tag,
    setTag,
    online,
    syncedAt,
    error,
    setError,
    notice,
    setNotice,
    theme,
    setTheme,
    update,
    editing,
    setEditing,
    deleting,
    setDeleting,
    name,
    setName,
    description,
    setDescription,
    tags,
    setTags,
    pushEnabled,
    pushAvailable,
    active,
    reconcile,
    login,
    logout,
    patch,
    remove,
    togglePush,
    go,
    open,
    allTags,
    filtered,
  };
}
