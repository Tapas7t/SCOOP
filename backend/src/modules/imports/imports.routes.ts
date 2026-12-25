// /imports (admin). The upload route takes multipart via multer instead of the JSON parser
// (PRD §6 middleware order): requireAuth → tenantContext → roleGuard → rate limit → multer.
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type RequestHandler, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer, { MulterError } from 'multer';
import { getAuth, requireAuth, roleGuard } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { type AppError, errorBody } from '../../utils/AppError.js';
import { type IdParams, idParams } from '../auth/auth.schemas.js';
import { checkFileName, EXCEL_HINT, invalidFile } from './csvFile.js';
import {
  type CheckImportBody,
  checkImportBody,
  type ConfirmImportBody,
  confirmImportBody,
  type ListImportsQuery,
  listImportsQuery,
} from './imports.schemas.js';
import type { ImportsConfig, ImportsService } from './imports.service.js';

function uploadMiddleware(config: ImportsConfig): RequestHandler {
  mkdirSync(config.uploadDir, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: config.uploadDir,
      // Random server-side name: the client's file name never touches the file system.
      filename: (_req, _file, cb) => {
        cb(null, `${randomBytes(16).toString('hex')}.csv`);
      },
    }),
    limits: { fileSize: config.maxBytes, files: 1, fields: 5, parts: 6 },
    // Synchronous filter (multer advisory CVE-2026-113872 concerns async ones).
    fileFilter: (_req, file, cb) => {
      try {
        checkFileName(file.originalname);
        cb(null, true);
      } catch (error) {
        cb(error as AppError);
      }
    },
  }).single('file');

  const mb = Math.round((config.maxBytes / (1024 * 1024)) * 10) / 10;
  return (req, res, next) => {
    upload(req, res, (error: unknown) => {
      if (error === undefined || error === null) {
        next();
      } else if (error instanceof MulterError) {
        next(
          invalidFile(
            error.code === 'LIMIT_FILE_SIZE'
              ? `This file is larger than ${String(mb)} MB. Split it into smaller files.`
              : 'Upload one CSV file in the "file" field.',
          ),
        );
      } else {
        next(error);
      }
    });
  };
}

/** Checks read the whole file, so they are limited too: this many times the upload limit. */
const CHECKS_PER_IMPORT = 10;

/** Per business (PRD §8: 10 imports per hour). */
function importRateLimiter(perHour: number, what: 'imports' | 'import-checks'): RequestHandler {
  return rateLimit({
    windowMs: 3_600_000,
    limit: perHour,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `${what}:${getAuth(req).tenantId}`,
    handler: (_req, res) => {
      res
        .status(429)
        .json(
          errorBody(
            'RATE_LIMIT_EXCEEDED',
            `Too many ${what === 'imports' ? 'imports' : 'file checks'} this hour. Try again later.`,
          ),
        );
    },
  });
}

export function createImportsRouter(deps: {
  imports: ImportsService;
  config: ImportsConfig;
  accessTokenSecret: string;
  importsPerHour?: number;
}): Router {
  const { imports } = deps;
  const importsPerHour = deps.importsPerHour ?? 10;
  const router = Router();
  router.use(requireAuth(deps.accessTokenSecret), tenantContext(), roleGuard('admin'));

  router.post(
    '/',
    importRateLimiter(importsPerHour, 'imports'),
    uploadMiddleware(deps.config),
    async (req, res) => {
      if (!req.file) throw invalidFile(`Choose a CSV file to upload. ${EXCEL_HINT}.`);
      const result = await imports.upload(
        { path: req.file.path, originalName: req.file.originalname, size: req.file.size },
        getAuth(req),
      );
      res.status(201).json({ success: true, data: result });
    },
  );

  router.get('/', validate({ query: listImportsQuery }), async (req, res) => {
    const result = await imports.list(req.query as unknown as ListImportsQuery);
    res.status(200).json({ success: true, ...result });
  });

  router.get('/:id', validate({ params: idParams }), async (req, res) => {
    const { id } = req.params as IdParams;
    res.status(200).json({ success: true, data: await imports.get(id) });
  });

  // Says what would happen to each row; saves nothing.
  router.post(
    '/:id/check',
    importRateLimiter(importsPerHour * CHECKS_PER_IMPORT, 'import-checks'),
    validate({ params: idParams, body: checkImportBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const result = await imports.check(id, req.body as CheckImportBody, getAuth(req));
      res.status(200).json({ success: true, data: result });
    },
  );

  router.post(
    '/:id/confirm',
    validate({ params: idParams, body: confirmImportBody }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      const result = await imports.confirm(id, req.body as ConfirmImportBody, getAuth(req));
      res.status(202).json({ success: true, data: result });
    },
  );

  router.get('/:id/errors.csv', validate({ params: idParams }), async (req, res) => {
    const { id } = req.params as IdParams;
    const imp = await imports.findOne(id); // 404 before any CSV header is sent
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="import-${id}-errors.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    await imports.writeErrorsCsv(imp, res);
    res.end();
  });

  return router;
}

export function defaultUploadDir(tmp: string): string {
  return join(tmp, 'scoop-imports');
}
