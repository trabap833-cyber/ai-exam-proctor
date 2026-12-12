import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApiRequest } from '../../server/app.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(
  req: IncomingMessage & { query?: Record<string, string | string[] | undefined> },
  res: ServerResponse
): Promise<void> {
  const rawFileId = req.query?.fileId;
  const fileId = Array.isArray(rawFileId) ? rawFileId[0] : rawFileId;
  const forcedPath =
    fileId && (!req.url || !req.url.startsWith(`/api/pdfs/${encodeURIComponent(fileId)}`))
      ? `/api/pdfs/${encodeURIComponent(fileId)}`
      : undefined;
  await handleApiRequest(req, res, forcedPath);
}
