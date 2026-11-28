'use client';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { request } from './api';
function keyBytes(key: string) {
  const raw = atob(
    (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'),
  );
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function useServiceWorker() {
  const [update, setUpdate] = useState<ServiceWorker | null>(null);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let registration: ServiceWorkerRegistration | undefined;
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        registration = reg;
        if (reg.waiting) setUpdate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller)
              setUpdate(worker);
          });
        });
      })
      .catch(() => {});
    const resume = () => {
      if (document.visibilityState === 'visible') void registration?.update();
    };
    document.addEventListener('visibilitychange', resume);
    let refreshing = false;
    const changed = () => {
      if (sessionStorage.getItem('memora-applying-update') === 'yes' && !refreshing) {
        refreshing = true;
        sessionStorage.removeItem('memora-applying-update');
        location.reload();
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', changed);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      navigator.serviceWorker.removeEventListener('controllerchange', changed);
    };
  }, []);
  return update;
}
export function usePushNotifications(
  auth: 'checking' | 'login' | 'ready',
  setBusy: Dispatch<SetStateAction<boolean>>,
  setError: Dispatch<SetStateAction<string>>,
) {
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushAvailable, setPushAvailable] = useState(false);
  useEffect(() => {
    if (auth !== 'ready') return;
    request<{ publicKey: string; enabled: boolean }>('/api/v1/push/config')
      .then((config) => setPushAvailable(config.enabled && !!config.publicKey))
      .catch(() => {});
    request<{ notificationsEnabled: boolean }>('/api/v1/preferences')
      .then(async (prefs) => {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
        const registration = await navigator.serviceWorker.ready;
        setPushEnabled(
          prefs.notificationsEnabled && !!(await registration.pushManager.getSubscription()),
        );
      })
      .catch(() => {});
  }, [auth]);
  async function togglePush() {
    setBusy(true);
    setError('');
    try {
      if (!pushEnabled) {
        if (!('Notification' in window) || !('PushManager' in window))
          throw new Error(
            'Push notifications are not supported in this browser. On iOS, add Memora to your Home Screen first.',
          );
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') throw new Error('Notification permission was not granted.');
      }
      const registration = await navigator.serviceWorker.ready;
      if (pushEnabled) {
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await request('/api/v1/push/subscriptions', {
            method: 'DELETE',
            body: JSON.stringify({ endpoint: subscription.endpoint }),
          });
          await subscription.unsubscribe();
        }
        await request('/api/v1/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ notificationsEnabled: false }),
        });
        setPushEnabled(false);
      } else {
        const config = await request<{ publicKey: string; enabled: boolean }>(
          '/api/v1/push/config',
        );
        if (!config.enabled)
          throw new Error('Push notifications are not configured on this server.');
        const subscription =
          (await registration.pushManager.getSubscription()) ||
          (await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(config.publicKey) as BufferSource,
          }));
        await request('/api/v1/push/subscriptions', {
          method: 'POST',
          body: JSON.stringify({ subscription: subscription.toJSON() }),
        });
        await request('/api/v1/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ notificationsEnabled: true }),
        });
        setPushEnabled(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update notifications.');
    } finally {
      setBusy(false);
    }
  }
  return { pushEnabled, pushAvailable, togglePush };
}
