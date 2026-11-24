export const crtConfig = {
  github: {
    username: 'Dospoint0',
    apiBase: 'https://api.github.com',
    /** Unauthenticated API allows 60 req/h/IP; cache to be a good citizen. */
    cacheTtlMs: 10 * 60 * 1000,
    cacheKeyPrefix: 'attic:github:',
    requestTimeoutMs: 9000,
    repos: 4,
    events: 4,
  },
};
