'use client';
import { Moon, Sun, SignOut } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { request } from '../client/api';

export function SettingsPanel({
  theme,
  busy,
  onToggleTheme,
  onLogout,
}: {
  theme: 'light' | 'dark';
  busy: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
}) {
  const [system, setSystem] = useState<{
    version: string;
    channel: string;
    commit: string;
    health: string;
    updateCommand: string;
  } | null>(null);
  const [update, setUpdate] = useState('');
  const [notesUrl, setNotesUrl] = useState('');
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    request<typeof system>('/api/v1/system')
      .then(setSystem)
      .catch(() => setUpdate('System information unavailable.'));
  }, []);
  async function checkUpdates() {
    setChecking(true);
    setUpdate('Checking…');
    setNotesUrl('');
    try {
      const result = await request<{ status: string; version?: string; notesUrl?: string }>(
        '/api/v1/system/update-check',
        { method: 'POST' },
      );
      const messages: Record<string, string> = {
        disabled: 'Update checks are disabled: no release source is configured.',
        unknown: 'A stable release could not be determined for this installation.',
        unavailable: 'Update check unavailable. Try again later.',
        current: `You are up to date (latest: ${result.version}).`,
        available: `Version ${result.version} is published. Run memora update to check upgrade compatibility.`,
      };
      setUpdate(messages[result.status] || 'Update check unavailable.');
      if (result.notesUrl) setNotesUrl(result.notesUrl);
    } catch {
      setUpdate('Update check unavailable. Try again later.');
    } finally {
      setChecking(false);
    }
  }
  return (
    <section className="settings-page">
      <div className="eyebrow">MAKE IT YOURS</div>
      <h1>Settings</h1>
      <p className="lead">A few small ways to make this space feel like yours.</p>
      <div className="settings-group">
        <h2>Appearance</h2>
        <div className="setting-row">
          <div>
            <strong>Dark mode</strong>
            <p>Choose a softer look for your workspace.</p>
          </div>
          <button className="secondary" onClick={onToggleTheme}>
            {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}{' '}
            {theme === 'light' ? 'Use dark mode' : 'Use light mode'}
          </button>
        </div>
      </div>
      <div className="settings-group">
        <h2>Install Memora</h2>
        <div className="setting-row">
          <div>
            <strong>Keep your workspace close</strong>
            <p>
              On iPhone or iPad, open Safari, tap Share, then choose Add to Home Screen. On other
              devices, use your browser’s install option.
            </p>
          </div>
        </div>
      </div>
      <div className="settings-group">
        <h2>System</h2>
        <div className="setting-row">
          <div>
            <strong>{system ? `Memora ${system.version}` : 'System information'}</strong>
            <p>
              {system
                ? `Channel: ${system.channel} · Commit: ${system.commit} · Health: ${system.health}`
                : 'Loading system information…'}
            </p>
            <p>
              Checking contacts GitHub for public release information. No workspace data is sent.
            </p>
            {update && <p role="status">{update}</p>}
            {notesUrl && (
              <p>
                <a href={notesUrl} target="_blank" rel="noreferrer">
                  Release notes
                </a>
              </p>
            )}
          </div>
          <button className="secondary" disabled={checking} onClick={checkUpdates}>
            Check for updates
          </button>
        </div>
      </div>
      <div className="settings-group">
        <h2>Account</h2>
        <div className="setting-row">
          <div>
            <strong>Sign out</strong>
            <p>This removes your saved offline workspace from this device.</p>
          </div>
          <button className="secondary" disabled={busy} onClick={onLogout}>
            <SignOut size={18} /> Sign out
          </button>
        </div>
      </div>
    </section>
  );
}

export function NotificationsPanel({
  busy,
  pushAvailable,
  pushEnabled,
  onTogglePush,
}: {
  busy: boolean;
  pushAvailable: boolean;
  pushEnabled: boolean;
  onTogglePush: () => void;
}) {
  return (
    <section className="settings-page">
      <div className="eyebrow">STAY IN THE LOOP</div>
      <h1>Notifications</h1>
      <p className="lead">Manage notifications for your channels.</p>
      <div className="settings-group">
        <div className="setting-row">
          <div>
            <strong>Push notifications</strong>
            <p>
              {pushAvailable
                ? 'Receive updates on this device when a surface changes. Turning them off pauses notifications on all devices.'
                : 'Push is unavailable until it is configured on your server.'}
            </p>
          </div>
          <button
            className="secondary"
            disabled={busy || (!pushAvailable && !pushEnabled)}
            onClick={onTogglePush}
          >
            {pushEnabled ? 'Turn off' : 'Enable notifications'}
          </button>
        </div>
      </div>
      <p className="hint">Memora does not store a notification inbox.</p>
      <p className="hint">On iOS, add Memora to your Home Screen before enabling notifications.</p>
    </section>
  );
}
