/*
  Generated images that nobody has kept yet.

  The rule: generating stores nothing. A run's candidates wait here, in
  this server's memory, until one is applied (then stored in Convex) or
  they expire. Unpicked images therefore never reach storage or the
  content studio.

  In memory means per server instance. Locally that is one process. On
  Vercel, a later call can land on another instance and miss its
  candidate; the tool then says to generate again. A shared short-lived
  cache (Vercel Runtime Cache) is the step before this is turned on in
  production.
*/

export interface ImageCandidate {
  candidateId: string;
  ownerUserId: string;
  base64: string;
  mimeType: string;
  alt: string;
  prompt: string;
  createdAtMs: number;
}

export interface ImageCandidateStore {
  put(candidate: Omit<ImageCandidate, "candidateId" | "createdAtMs">): ImageCandidate;
  get(args: { candidateId: string; ownerUserId: string }): ImageCandidate | null;
  delete(candidateId: string): void;
  ttlMinutes: number;
}

const DEFAULT_TTL_MINUTES = 30;
/*
  About 1 MB each; a cap keeps a busy instance from holding hundreds.
*/
const DEFAULT_MAX_CANDIDATES = 60;

function createCandidateId(): string {
  return `img_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

export function createImageCandidateStore({
  ttlMinutes = DEFAULT_TTL_MINUTES,
  maxCandidates = DEFAULT_MAX_CANDIDATES,
  now = () => Date.now(),
}: {
  ttlMinutes?: number;
  maxCandidates?: number;
  now?: () => number;
} = {}): ImageCandidateStore {
  const candidates = new Map<string, ImageCandidate>();
  const ttlMs = ttlMinutes * 60_000;

  function evictExpired() {
    const cutoff = now() - ttlMs;
    for (const [candidateId, candidate] of candidates) {
      if (candidate.createdAtMs <= cutoff) {
        candidates.delete(candidateId);
      }
    }
  }

  return {
    ttlMinutes,
    put(input) {
      evictExpired();
      while (candidates.size >= maxCandidates) {
        const oldestId = candidates.keys().next().value;
        if (oldestId === undefined) {
          break;
        }
        candidates.delete(oldestId);
      }
      const candidate: ImageCandidate = { ...input, candidateId: createCandidateId(), createdAtMs: now() };
      candidates.set(candidate.candidateId, candidate);
      return candidate;
    },
    get({ candidateId, ownerUserId }) {
      evictExpired();
      const candidate = candidates.get(candidateId);
      /*
        Someone else's candidate reads as missing, never as forbidden: the
        id says nothing about whether it exists.
      */
      return candidate !== undefined && candidate.ownerUserId === ownerUserId ? candidate : null;
    },
    delete(candidateId) {
      candidates.delete(candidateId);
    },
  };
}
