'use client';
import { ArrowLeft, ArrowRight, PushPin as Pin, SquaresFour, Trash } from '@phosphor-icons/react';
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
        <ArrowLeft size={17} /> Back to workspace
      </button>
      <div className="detail-heading">
        <div>
          <div className="eyebrow">YOUR WORKSPACE</div>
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
