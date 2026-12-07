// Catch-all function for the same-origin Supabase proxy.
// /api/supa/<anything> must reach the express proxy route in dev-server.js —
// the api/[...route] catch-all does not match multi-segment paths on Vercel,
// so this nested catch-all covers /api/supa/rest/v1/..., /auth/v1/..., etc.
import type { VercelRequest, VercelResponse } from '@vercel/node';
// @ts-expect-error dev-server.js has no type declarations
import app from '../dev-server.js';

export const config = {
  api: { bodyParser: false },
};

export default function handler(req: VercelRequest, res: VercelResponse) {
  return app(req, res);
}
