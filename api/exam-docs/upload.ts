import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApiRequest } from '../../server/app.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleApiRequest(req, res, '/api/exam-docs/upload');
}
