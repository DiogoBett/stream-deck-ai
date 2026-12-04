import assert from "node:assert/strict";
import test from "node:test";

import {
	fetchPersonalBillingSummary,
	fetchPersonalCopilotUsage,
} from "../src/github-api.ts";

test("fetchPersonalCopilotUsage calls the user-level billing endpoint and sums usageItems", async () => {
	let requestedUrl = "";
	let requestedHeaders: HeadersInit | undefined;
	const originalFetch = globalThis.fetch;
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		requestedUrl = String(input);
		requestedHeaders = init?.headers;
		return new Response(
			JSON.stringify({
				usageItems: [
					{ grossQuantity: 120, unitType: "REQUESTS" },
					{ grossQuantity: 30, unitType: "REQUESTS" },
				],
			}),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	}) as typeof fetch;

	try {
		const total = await fetchPersonalCopilotUsage(
			{ username: "octocat", pat: "ghp_test" },
			"premium_request",
		);
		assert.equal(total, 150);
		assert.match(
			requestedUrl,
			/^https:\/\/api\.github\.com\/users\/octocat\/settings\/billing\/premium_request\/usage\?year=\d+&month=\d+$/,
		);
		const headersRecord = requestedHeaders as Record<string, string>;
		assert.equal(headersRecord["X-GitHub-Api-Version"], "2026-03-10");
		assert.equal(headersRecord.Authorization, "Bearer ghp_test");
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("fetchPersonalBillingSummary surfaces 401, 403, and 404 errors clearly", async () => {
	const originalFetch = globalThis.fetch;

	try {
		for (const [status, pattern] of [
			[401, /HTTP 401/],
			[403, /Plan: read/],
			[404, /HTTP 404/],
		] as const) {
			globalThis.fetch = (async () => new Response("{}", { status })) as typeof fetch;
			await assert.rejects(
				() => fetchPersonalBillingSummary({ username: "octocat", pat: "ghp_test" }),
				pattern,
			);
		}
	} finally {
		globalThis.fetch = originalFetch;
	}
});
