export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export const notFound = (what = 'resource') => new HttpError(404, 'not_found', `${what} not found`);
export const forbidden = (msg = 'forbidden') => new HttpError(403, 'forbidden', msg);
export const bad = (msg: string, d?: unknown) => new HttpError(400, 'invalid_request', msg, d);
