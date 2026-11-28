import { PublicationError } from '../application/publication';
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export const fail = (status: number, code: string, message: string): never => {
  throw new HttpError(status, code, message);
};
export function json(value: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}
const hasUnpairedSurrogate = (value: string) =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value);
export async function body(
  request: Request,
  limit = 262144,
): Promise<{ value: Record<string, unknown>; raw: string }> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    fail(415, 'content_type', 'Expected application/json');
  if (Number(request.headers.get('content-length') || 0) > limit)
    fail(413, 'too_large', 'Request is too large');
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        fail(413, 'too_large', 'Request is too large');
      }
      chunks.push(value);
    }
  }
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    const pending: unknown[] = [value];
    while (pending.length) {
      const item = pending.pop();
      if (typeof item === 'string' && (item.includes('\0') || hasUnpairedSurrogate(item)))
        throw new Error();
      if (item && typeof item === 'object') {
        for (const [key, child] of Object.entries(item)) {
          if (key.includes('\0') || hasUnpairedSurrogate(key)) throw new Error();
          pending.push(child);
        }
      }
    }
    return { value: value as Record<string, unknown>, raw };
  } catch {
    return fail(400, 'invalid_json', 'Expected a JSON object');
  }
}
export function errorResponse(error: unknown): Response {
  if (error instanceof PublicationError) {
    const status =
      error.code === 'not_found' ? 404 : error.code === 'revision_conflict' ? 409 : 400;
    return json({ error: { code: error.code, message: error.message } }, status);
  }
  if (error instanceof HttpError)
    return json({ error: { code: error.code, message: error.message } }, error.status);
  return json({ error: { code: 'internal_error', message: 'An internal error occurred' } }, 500);
}
