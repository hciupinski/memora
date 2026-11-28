'use client';

import {
  ArrowClockwise,
  ArrowRight,
  Bell,
  BookOpen,
  Check,
  CirclesFour,
  Gear,
  House,
  MagnifyingGlass,
  PushPin as Pin,
  SquaresFour,
  WifiSlash,
  X,
} from '@phosphor-icons/react';
import { SurfaceDetail, SurfaceGrid, time } from './workspace-surfaces';
import { SettingsPanel, NotificationsPanel } from './workspace-panels';
import { WorkspaceDialogs } from './workspace-dialogs';
import { LoginPanel } from './workspace-login';
import { sortSurfaces } from '../client/sync';
import { useWorkspace, type Tab } from '../client/use-workspace';

const tabs: { id: Tab; label: string; icon: typeof House }[] = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'workspace', label: 'Workspace', icon: SquaresFour },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'settings', label: 'Settings', icon: Gear },
];
export function Workspace() {
  const workspace = useWorkspace();
  const {
    auth,
    busy,
    surfaces,
    tab,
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
    setEditing,
    setDeleting,
    setName,
    setDescription,
    setTags,
    pushEnabled,
    pushAvailable,
    active,
    reconcile,
    logout,
    patch,
    togglePush,
    go,
    open,
    allTags,
    filtered,
  } = workspace;
  if (auth === 'checking')
    return (
      <main className="center-screen">
        <div className="brand-mark">
          <CirclesFour size={25} weight="fill" />
        </div>
        <p>Opening your workspace...</p>
      </main>
    );
  if (auth === 'login') return <LoginPanel workspace={workspace} />;
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="wordmark">
          <span className="brand-mark">
            <CirclesFour size={21} weight="fill" />
          </span>
          <strong>memora</strong>
        </div>
        <div className="side-label">YOUR SPACE</div>
        <nav aria-label="Main navigation">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              aria-label={label}
              className={`nav-item ${tab === id ? 'active' : ''}`}
              onClick={() => go(id)}
            >
              <Icon size={20} weight={tab === id ? 'fill' : 'regular'} />
              <span>{label}</span>
              {id === 'workspace' && <small>{surfaces.length}</small>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="side-note">
            <span className="side-note-icon">
              <BookOpen size={19} />
            </span>
            <div>
              <strong>Made for your ideas.</strong>
              <p>All your surfaces, in one calm place.</p>
            </div>
          </div>
          <div className="connection">
            <span className={online ? 'status-dot' : 'status-dot offline'} />
            {online ? 'Workspace synced' : 'Offline view'}
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Memora</span>
            <span>/</span>
            <strong>{active ? active.name : tabs.find((x) => x.id === tab)?.label}</strong>
          </div>
          <div className="top-actions">
            <span className="sync-label">
              <span className={online ? 'status-dot' : 'status-dot offline'} />
              {online ? 'Up to date' : 'Offline'}
            </span>
            <button
              className="icon-button"
              aria-label="Refresh workspace"
              onClick={() => void reconcile()}
            >
              <ArrowClockwise size={20} />
            </button>
          </div>
        </header>
        <div className="content">
          {error && (
            <div className="banner" role="status">
              <WifiSlash size={18} />
              <span>{error}</span>
              <button aria-label="Dismiss" onClick={() => setError('')}>
                <X size={17} />
              </button>
            </div>
          )}
          {notice && (
            <div className="banner" role="status">
              {notice}
              <button aria-label="Dismiss" onClick={() => setNotice('')}>
                <X size={17} />
              </button>
            </div>
          )}
          {update && (
            <div className="banner">
              <span>A new version of Memora is ready.</span>
              <button
                className="text-button"
                onClick={() => {
                  sessionStorage.setItem('memora-applying-update', 'yes');
                  update.postMessage('SKIP_WAITING');
                }}
              >
                Reload to update
              </button>
            </div>
          )}
          {active ? (
            <SurfaceDetail
              active={active}
              onBack={() => setSelected(null)}
              onEdit={() => {
                setName(active.name);
                setDescription(active.description);
                setTags(active.tags.join(', '));
                setEditing(true);
              }}
              onPin={() => void patch(active, { pinned: !active.pinned })}
              onDelete={() => setDeleting(true)}
            />
          ) : tab === 'settings' ? (
            <SettingsPanel
              theme={theme}
              busy={busy}
              onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              onLogout={() => void logout()}
            />
          ) : tab === 'notifications' ? (
            <NotificationsPanel
              busy={busy}
              pushAvailable={pushAvailable}
              pushEnabled={pushEnabled}
              onTogglePush={() => void togglePush()}
            />
          ) : (
            <>
              {tab === 'home' ? (
                <>
                  <div className="welcome">
                    <div>
                      <div className="eyebrow">A LITTLE SPACE OF YOUR OWN</div>
                      <h1>
                        Welcome to Memora<span className="period">.</span>
                      </h1>
                      <p>Everything you need, right where you left it.</p>
                    </div>
                    <div className="welcome-art" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                  <div className="overview">
                    <div>
                      <span className="overview-icon">
                        <SquaresFour size={21} />
                      </span>
                      <div>
                        <strong>{surfaces.length}</strong>
                        <p>Surfaces in your workspace</p>
                      </div>
                    </div>
                    <div>
                      <span className="overview-icon">
                        <Pin size={21} />
                      </span>
                      <div>
                        <strong>{surfaces.filter((s) => s.pinned).length}</strong>
                        <p>Pinned for easy access</p>
                      </div>
                    </div>
                    <div>
                      <span className="overview-icon">
                        <Check size={21} />
                      </span>
                      <div>
                        <strong>{online ? 'Synced' : 'Offline'}</strong>
                        <p>
                          {syncedAt ? `Last checked ${time(syncedAt)}` : 'Waiting for a connection'}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="section-heading">
                    <div>
                      <div className="eyebrow">PICK UP WHERE YOU LEFT OFF</div>
                      <h2>Recent surfaces</h2>
                      <p>Your latest updates, gathered here.</p>
                    </div>
                    <button className="text-button" onClick={() => go('workspace')}>
                      View workspace <ArrowRight size={17} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="page-heading">
                    <div>
                      <div className="eyebrow">EVERYTHING IN ONE PLACE</div>
                      <h1>
                        Your workspace<span className="period">.</span>
                      </h1>
                      <p>Find and revisit the surfaces you’ve saved.</p>
                    </div>
                    <span className="count-pill">
                      {surfaces.length} {surfaces.length === 1 ? 'surface' : 'surfaces'}
                    </span>
                  </div>
                  <div className="filters">
                    <label className="search">
                      <MagnifyingGlass size={19} />
                      <span className="sr-only">Search surfaces</span>
                      <input
                        placeholder="Search your workspace..."
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    <label className="tag-select">
                      <span className="sr-only">Filter by tag</span>
                      <select value={tag} onChange={(e) => setTag(e.target.value)}>
                        <option value="All">All tags</option>
                        {allTags.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                </>
              )}
              {surfaces.length === 0 ? (
                <div className="empty">
                  <span className="empty-icon">
                    <SquaresFour size={27} />
                  </span>
                  <h3>A little room to begin.</h3>
                  <p>When a surface is published to Memora, it will find its home here.</p>
                </div>
              ) : filtered.length === 0 ? (
                <div className="empty">
                  <h3>No surfaces found.</h3>
                  <p>Try another search or tag.</p>
                </div>
              ) : (
                <SurfaceGrid
                  surfaces={tab === 'home' ? sortSurfaces(surfaces).slice(0, 6) : filtered}
                  onOpen={open}
                />
              )}
            </>
          )}
        </div>
      </main>
      <nav className="mobile-nav" aria-label="Main navigation">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => go(id)}>
            <Icon size={22} weight={tab === id ? 'fill' : 'regular'} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <WorkspaceDialogs workspace={workspace} />
    </div>
  );
}
