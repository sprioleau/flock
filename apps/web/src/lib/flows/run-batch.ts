/*
  Helpers for a node that runs several times in one press of Run (a list,
  variables, variations).
*/

/*
  Run `work` on every item with at most `limit` in flight, keeping results
  in input order. A failure is reported in place, never thrown, so one bad
  call doesn't lose the others' results.
*/
export async function mapSettledWithLimit<Input, Output>({
  items,
  limit,
  work,
}: {
  items: Input[];
  limit: number;
  work: (item: Input, index: number) => Promise<Output>;
}): Promise<({ isOk: true; value: Output } | { isOk: false; error: unknown })[]> {
  const results: ({ isOk: true; value: Output } | { isOk: false; error: unknown })[] = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { isOk: true, value: await work(items[index] as Input, index) };
      } catch (error) {
        results[index] = { isOk: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

/*
  "café · Rooftop", or undefined when nothing fanned out.
*/
export function joinRunLabels(labels: string[]): string | undefined {
  const parts = labels.filter((label) => label.trim().length > 0);
  return parts.length === 0 ? undefined : parts.join(" · ");
}
