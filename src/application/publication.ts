import type { Principal, SurfaceSnapshot } from '../core/types';
import { validPublicationMetadata } from '../core/publication';
export { validSurfaceId } from '../core/publication';
export type PublicationErrorCode =
  'invalid_metadata' | 'invalid_revision' | 'not_found' | 'revision_conflict';
export class PublicationError extends Error {
  constructor(
    public readonly code: PublicationErrorCode,
    message: string,
  ) {
    super(message);
  }
}
export function publicationMetadata(input: Record<string, unknown>, old?: SurfaceSnapshot) {
  const name = input.name ?? old?.name;
  const description = input.description ?? old?.description ?? '';
  const tags = input.tags ?? old?.tags ?? [];
  const pinned = input.pinned ?? old?.pinned ?? false;
  if (!validPublicationMetadata({ name, description, tags, pinned }))
    throw new PublicationError('invalid_metadata', 'Invalid surface metadata');
  return {
    name: name as string,
    description: description as string,
    tags: tags as string[],
    pinned: pinned as boolean,
  };
}
export function authorizeSurface(principal: Principal, snapshot: SurfaceSnapshot): void {
  if (principal.kind !== 'owner' && snapshot.producerId !== principal.id)
    throw new PublicationError('not_found', 'Surface not found');
}
export function checkRevision(revision: unknown, current: number): void {
  if (!Number.isSafeInteger(revision) || (revision as number) < 1)
    throw new PublicationError('invalid_revision', 'Expected a positive revision');
  if (revision !== current)
    throw new PublicationError('revision_conflict', 'Surface revision is stale');
}
