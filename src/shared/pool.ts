/**
 * Executes an asynchronous worker across a list of items with bounded concurrency.
 *
 * @remarks
 * Results are written into their original input indices, so the returned array
 * preserves the ordering of `items` regardless of worker completion order.
 *
 * @typeParam T - Type of each input item.
 * @typeParam R - Type of each worker result.
 * @param items - Read-only list of input items to process.
 * @param concurrency - Maximum number of concurrent workers, clamped to `[1, items.length]`.
 * @param worker - Async function invoked for each item and its zero-based index.
 * @returns A promise that resolves to the collected results in input order.
 */
export async function runPool<T, R>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    if (items.length === 0) return [];
    const results = new Array<R>(items.length);
    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    let cursor = 0;

    /**
     * Claims successive indices from the shared cursor until all items are processed.
     */
    async function runWorker(): Promise<void> {
        while (cursor < items.length) {
            const idx = cursor++;
            const item = items[idx];
            if (item !== undefined) {
                results[idx] = await worker(item, idx);
            }
        }
    }

    await Promise.all(Array.from({length: workerCount}, () => runWorker()));
    return results;
}
