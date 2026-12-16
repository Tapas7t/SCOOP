// Sentry initialisation. Must load before express so Sentry can instrument it:
// production runs `node --import ./dist/instrument.js` (see the start script), and server.ts
// also imports this first. Does nothing unless SENTRY_DSN is set.
//
// @sentry/node v11 captures Express errors through its auto-enabled expressIntegration()
// (5xx only by default); the old setupExpressErrorHandler() is deprecated, so app.ts doesn't use it.
import * as Sentry from '@sentry/node';
import type { ExhaustiveDataCollection } from '@sentry/node';
import { env } from './config/env.js';

export const sentryEnabled = env.SENTRY_DSN !== undefined;

// PRD §8: lead phones and emails must never reach Sentry. v11 replaced `sendDefaultPii: false`
// with `dataCollection`, whose defaults collect users, cookies, headers, query params and bodies,
// so every category is switched off explicitly. `satisfies ExhaustiveDataCollection` makes the
// build fail when an SDK update adds a new category, forcing a decision before it is collected.
const dataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 5,
} satisfies ExhaustiveDataCollection;

if (env.SENTRY_DSN !== undefined) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    dataCollection,
    tracesSampleRate: 0,
    // Belt and braces: strip request data and user details even if a default changes.
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.query_string;
        delete event.request.headers;
      }
      if (event.user) event.user = { id: event.user.id };
      return event;
    },
  });
}
