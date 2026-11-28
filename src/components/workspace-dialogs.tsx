'use client';
import type { useWorkspace } from '../client/use-workspace';
export function WorkspaceDialogs({ workspace }: { workspace: ReturnType<typeof useWorkspace> }) {
  const {
    editing,
    active,
    name,
    description,
    tags,
    setName,
    setDescription,
    setTags,
    patch,
    busy,
    setEditing,
    deleting,
    setDeleting,
    remove,
  } = workspace;
  return (
    <>
      {editing && active && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="edit-title">
            <h2 id="edit-title">Edit details</h2>
            <p>Update how this surface appears in your workspace.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void patch(active, {
                  name,
                  description,
                  tags: tags
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean),
                });
              }}
            >
              <label htmlFor="surface-name">Name</label>
              <input
                id="surface-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus
              />
              <label htmlFor="surface-description">Description</label>
              <textarea
                id="surface-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <label htmlFor="surface-tags">
                Tags <span>(comma separated)</span>
              </label>
              <input id="surface-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
              <div className="modal-actions">
                <button type="button" className="secondary" onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button className="primary" disabled={busy}>
                  Save changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {deleting && active && (
        <div className="modal-backdrop">
          <div
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-title"
            aria-describedby="delete-description"
          >
            <h2 id="delete-title">Delete {active.name}?</h2>
            <p id="delete-description">
              This permanently removes this surface from your workspace. This cannot be undone.
            </p>
            <div className="modal-actions">
              <button className="secondary" autoFocus onClick={() => setDeleting(false)}>
                Cancel
              </button>
              <button className="danger" disabled={busy} onClick={() => void remove(active)}>
                Delete surface
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
