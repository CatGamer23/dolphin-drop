export async function runPool<T, R>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    if (items.length === 0) return [];
    const results = new Array<R>(items.length);
    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    let cursor = 0;

    async function runWorker() {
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
