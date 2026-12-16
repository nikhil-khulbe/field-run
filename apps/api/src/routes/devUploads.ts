import { Router } from 'express';
import multer from 'multer';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { HttpError } from '../errors';
import { UPLOAD_KEY_PATTERN, verifyDevUpload, verifyDevView } from '../services/uploads';

// Tests get their own folder, because they delete it afterwards.
const UPLOAD_DIR = path.resolve(
  __dirname,
  config.NODE_ENV === 'test' ? '../../.uploads-test' : '../../.uploads',
);

/** Stands in for Cloudinary on a developer machine. Never mounted in production. */
export function devUploadRoutes() {
  const router = Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

  router.post('/', upload.single('file'), async (req, res) => {
    const { public_id: key, timestamp, signature } = req.body ?? {};
    if (
      typeof key !== 'string' ||
      !UPLOAD_KEY_PATTERN.test(key) ||
      !verifyDevUpload(key, String(timestamp), String(signature))
    ) {
      throw new HttpError(401, 'BAD_SIGNATURE');
    }
    if (!req.file) throw new HttpError(400, 'NO_FILE');

    const target = path.join(UPLOAD_DIR, key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, req.file.buffer);
    res.json({ public_id: key });
  });

  router.get('/jobs/:jobId/:name', (req, res, next) => {
    const { jobId, name } = req.params;
    const key = `jobs/${jobId}/${name}`;
    const { expires, signature } = req.query;
    if (
      !UPLOAD_KEY_PATTERN.test(key) ||
      !verifyDevView(key, String(expires), String(signature))
    ) {
      throw new HttpError(401, 'BAD_SIGNATURE');
    }
    // Stored without an extension: the kind in the name says what it is.
    res.type(name.startsWith('photo') ? 'jpeg' : 'png');
    res.sendFile(key, { root: UPLOAD_DIR }, (error) => {
      if (error) next(new HttpError(404, 'NOT_FOUND'));
    });
  });

  return router;
}
