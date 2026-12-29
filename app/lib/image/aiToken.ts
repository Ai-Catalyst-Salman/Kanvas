/**
 * Batch 30: how the lazy cloud AI client gets the signed-in Google access token without importing the Drive
 * runtime: the runtime registers a getter here (in memory only; the token is sent solely in an Authorization
 * header to our own /api/image-ai, never in a URL, storage or log).
 */
let provider: (() => string | null) | null = null;

export function setAiTokenProvider(p: (() => string | null) | null) {
  provider = p;
}

export const aiToken = (): string | null => {
  try {
    return provider?.() ?? null;
  } catch {
    return null;
  }
};
