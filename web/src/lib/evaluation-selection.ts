/** Prefer reviewed releases, then (when isFresh is given) the group member re-scored under the newest standard, across catalogue merges, keeping equal-priority order. */
export function preferEvaluation<T extends { rubricVersion: string }>(
  current: T | null | undefined, candidate: T | null | undefined,
  isReviewed: (evaluation: T) => boolean, preferFull = true, isFresh?: (evaluation: T) => boolean,
): T | null {
  if (!current) return candidate ?? null;
  if (!candidate) return current;
  const priority = (evaluation: T) => isReviewed(evaluation) ? 3 : isFresh?.(evaluation) ? 2 : preferFull && evaluation.rubricVersion !== 'lite-3' ? 1 : 0;
  return priority(candidate) > priority(current) ? candidate : current;
}
