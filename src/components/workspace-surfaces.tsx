'use client';
import {
  ArrowLeft,
  ArrowRight,
  MagnifyingGlass,
  PushPin as Pin,
  SquaresFour,
  Trash,
} from '@phosphor-icons/react';
import type { SurfaceSnapshot } from '../core/types';
import { SurfaceRenderer } from './surface-renderer';
export function time(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unknown'
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
export function SurfaceDetail({
  active,
  onBack,
  onEdit,
  onPin,
  onDelete,
}: {
  active: SurfaceSnapshot;
  onBack: () => void;
  onEdit: () => void;
  onPin: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <button className="back-link" onClick={onBack}>
        <ArrowLeft size={17} /> Back to channels
      </button>
      <div className="detail-heading">
        <div>
          <div className="eyebrow">YOUR CHANNEL</div>
          <h1>{active.name}</h1>
          <p>{active.description || 'Your saved surface.'}</p>
          <div className="metadata">
            Updated {time(active.updatedAt)} <span>·</span> Revision {active.revision}
          </div>
        </div>
        <div className="detail-actions">
          <button className="secondary" onClick={onEdit}>
            Edit details
          </button>
          <button
            className="icon-button"
            aria-label={active.pinned ? 'Unpin surface' : 'Pin surface'}
            onClick={onPin}
          >
            <Pin size={19} weight={active.pinned ? 'fill' : 'regular'} />
          </button>
          <button
            className="icon-button danger-icon"
            aria-label="Delete surface"
            onClick={onDelete}
          >
            <Trash size={19} />
          </button>
        </div>
      </div>
      <div className="surface-stage">
        <SurfaceRenderer surface={active} />
      </div>
    </>
  );
}
export function SurfaceGrid({
  surfaces,
  onOpen,
}: {
  surfaces: SurfaceSnapshot[];
  onOpen: (surface: SurfaceSnapshot) => void;
}) {
  return (
    <div className="surface-grid">
      {surfaces.map((surface) => (
        <button className="surface-card" key={surface.id} onClick={() => onOpen(surface)}>
          <div className="card-top">
            <span className="card-icon">
              <SquaresFour size={21} />
            </span>
            {surface.pinned && <Pin size={17} weight="fill" className="pinned" />}
          </div>
          <h3>{surface.name}</h3>
          <p>{surface.description || 'Open this surface to see its contents.'}</p>
          <div className="card-tags">
            {surface.tags.slice(0, 3).map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
          <div className="card-footer">
            <span>Updated {time(surface.updatedAt)}</span>
            <ArrowRight size={18} />
          </div>
        </button>
      ))}
    </div>
  );
}

export function ChannelHome({
  surfaces,
  query,
  onQuery,
  onOpen,
}: {
  surfaces: SurfaceSnapshot[];
  query: string;
  onQuery: (value: string) => void;
  onOpen: (surface: SurfaceSnapshot) => void;
}) {
  const term = query.trim().toLowerCase();
  const matching = surfaces.filter((surface) =>
    `${surface.name} ${surface.description} ${surface.tags.join(' ')}`.toLowerCase().includes(term),
  );
  const pinned = matching.filter((surface) => surface.pinned);
  return (
    <div className="channel-home">
      <div className="page-heading">
        <div>
          <h1>Your home</h1>
          <p>A private space for your channels and apps.</p>
        </div>
      </div>
      <label className="search home-search">
        <MagnifyingGlass size={20} aria-hidden="true" />
        <span className="sr-only">Search channels</span>
        <input
          type="search"
          placeholder="Search channels"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      </label>
      {pinned.length > 0 && (
        <section aria-labelledby="pinned-heading" className="channel-section">
          <div className="channel-heading">
            <h2 id="pinned-heading">Pinned channels</h2>
            <span>{pinned.length}</span>
          </div>
          <div className="pinned-grid">
            {pinned.map((surface) => (
              <button className="pinned-channel" key={surface.id} onClick={() => onOpen(surface)}>
                <span className="channel-icon">
                  <SquaresFour size={22} />
                </span>
                <span className="channel-copy">
                  <strong>{surface.name}</strong>
                  <span>{surface.description || 'Open channel'}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section aria-labelledby="channels-heading" className="channel-section">
        <div className="channel-heading">
          <h2 id="channels-heading">All channels</h2>
          <span>{matching.length}</span>
        </div>
        {matching.length === 0 ? (
          <div className="empty">
            <h3>{surfaces.length ? 'No channels found.' : 'Your channels will appear here.'}</h3>
            <p>{surfaces.length ? 'Try another search.' : 'Publish a surface to get started.'}</p>
          </div>
        ) : (
          <div className="channel-list">
            {matching.map((surface) => (
              <button className="channel-row" key={surface.id} onClick={() => onOpen(surface)}>
                <span className="channel-icon">
                  <SquaresFour size={22} />
                </span>
                <span className="channel-copy">
                  <strong>{surface.name}</strong>
                  <span>{surface.description || 'Open channel'}</span>
                </span>
                <ArrowRight size={19} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
