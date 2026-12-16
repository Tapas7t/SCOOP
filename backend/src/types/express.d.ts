// Augments Express's Request with fields our middleware sets.
export {};

declare global {
  namespace Express {
    interface Request {
      /** Set by requestId(): incoming X-Request-Id if well-formed, otherwise a UUID. */
      id: string;
    }
  }
}
