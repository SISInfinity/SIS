import type { ErrorRequestHandler } from 'express';

/** An error with an HTTP status and a message that is safe to show people. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
}

export const badRequest = (message: string, body?: Record<string, unknown>) => new HttpError(400, message, body);
export const notFound = (message = 'Not found.') => new HttpError(404, message);
export const forbidden = (message = 'Only a Super Admin can make changes here.') => new HttpError(403, message);
export const conflict = (message: string, body?: Record<string, unknown>) => new HttpError(409, message, body);

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) { res.status(err.status).json({ error: err.message, ...err.body }); return; }
  if (err?.type === 'entity.too.large') { res.status(413).json({ error: 'The request is too large.' }); return; }
  if (err?.type === 'entity.parse.failed') { res.status(400).json({ error: 'The request body is not valid JSON.' }); return; }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
};
