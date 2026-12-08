import {describe, expect, test} from "bun:test";
import {runPool} from "../../src/shared/pool";

describe("runPool bounded concurrency worker pool", () => {
    test("returns empty array immediately for empty inputs", async () => {
        let called = false;
        const result = await runPool([], 4, async () => {
            called = true;
            return 1;
        });
        expect(result).toEqual([]);
        expect(called).toBe(false);
    });

    test("preserves input order even when workers finish out of order", async () => {
        const delays = [40, 5, 25, 1];
        const result = await runPool(delays, 4, async (ms, idx) => {
            await new Promise((r) => setTimeout(r, ms));
            return `${idx}:${ms}`;
        });
        expect(result).toEqual(["0:40", "1:5", "2:25", "3:1"]);
    });

    test("caps active workers to configured concurrency", async () => {
        let active = 0;
        let peak = 0;
        const items = Array.from({length: 12}, (_, i) => i);

        const result = await runPool(items, 3, async (item) => {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise((r) => setTimeout(r, 8));
            active -= 1;
            return item * 2;
        });

        expect(peak).toBeLessThanOrEqual(3);
        expect(peak).toBeGreaterThan(1);
        expect(result).toEqual(items.map((x) => x * 2));
    });

    test("handles concurrency <= 0 by running at least 1 worker", async () => {
        const result = await runPool([10, 20, 30], 0, async (x) => x + 1);
        expect(result).toEqual([11, 21, 31]);
    });

    test("propagates worker errors", async () => {
        let caught: unknown;
        try {
            await runPool([1, 2, 3], 2, async (item) => {
                if (item === 2) throw new Error("boom");
                return item;
            });
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        expect((caught as Error).message).toBe("boom");
    });
});
