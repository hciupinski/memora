export const PUBLICATION_LIMITS = {
  id: 128,
  name: 120,
  description: 1000,
  tags: 20,
  tag: 50,
} as const;
export function validSurfaceId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id);
}
export function validPublicationMetadata(value: {
  name: unknown;
  description: unknown;
  tags: unknown;
  pinned: unknown;
}): boolean {
  return (
    typeof value.name === 'string' &&
    !!value.name.trim() &&
    value.name.length <= PUBLICATION_LIMITS.name &&
    typeof value.description === 'string' &&
    value.description.length <= PUBLICATION_LIMITS.description &&
    Array.isArray(value.tags) &&
    value.tags.length <= PUBLICATION_LIMITS.tags &&
    value.tags.every((t) => typeof t === 'string' && t.length <= PUBLICATION_LIMITS.tag) &&
    typeof value.pinned === 'boolean'
  );
}
