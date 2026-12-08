import { expect, test } from "bun:test";
import { firstPageOnly, onNews } from "./paging.ts";

test("showing the latest keeps only a paged list's first page; other data is left alone", () => {
	expect(firstPageOnly({ pages: [[1], [2], [3]], pageParams: [undefined, 10, 20] })).toEqual({ pages: [[1]], pageParams: [undefined] });
	const plain = { users: [1, 2] };
	expect(firstPageOnly(plain)).toBe(plain);
	expect(firstPageOnly(undefined)).toBeUndefined();
});

test("news refetches a list on its first page, but holds one the reader paged through", () => {
	expect(onNews({ pages: [[1]], pageParams: [undefined] })).toBe("refetch");
	expect(onNews({ pages: [[1], [2]], pageParams: [undefined, 10] })).toBe("hold");
	expect(onNews([{ id: 1 }])).toBe("refetch");
	expect(onNews(undefined)).toBe("refetch");
});
