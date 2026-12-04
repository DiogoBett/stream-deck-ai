import {
	COPILOT_ERROR_MESSAGES,
	GITHUB_API,
} from "./constants.ts";
import {
	getConfiguredGitHubCredentials,
	sumCopilotUsage,
	type CopilotUsageItem,
	type CopilotUsageMetric,
	type GitHubCredentials,
} from "./usage-format.ts";

export async function fetchPersonalCopilotUsage(
	credentials: GitHubCredentials,
	metric: CopilotUsageMetric,
): Promise<number> {
	const { username, pat: token } = requireConfiguredCredentials(credentials);
	const query = buildBillingMonthQuery();
	const usageUrl = `${GITHUB_API.BASE_URL}${GITHUB_API.USER_PATH}${encodeURIComponent(username)}${GITHUB_API.BILLING_PATH}${metric}${GITHUB_API.USAGE_PATH_SUFFIX}?${query}`;
	const usagePayload = await fetchBillingJson(usageUrl, token);

	if (
		!isRecord(usagePayload) ||
		!Array.isArray(usagePayload.usageItems) ||
		!usagePayload.usageItems.every(isUsageItem)
	) {
		throw new Error(COPILOT_ERROR_MESSAGES.UNEXPECTED_USAGE_REPORT);
	}

	return sumCopilotUsage(usagePayload.usageItems);
}

/**
 * Validates credentials and Plan:read permission against the personal billing summary endpoint.
 */
export async function fetchPersonalBillingSummary(
	credentials: GitHubCredentials,
): Promise<Record<string, unknown>> {
	const { username, pat: token } = requireConfiguredCredentials(credentials);
	const query = buildBillingMonthQuery();
	const summaryUrl = `${GITHUB_API.BASE_URL}${GITHUB_API.USER_PATH}${encodeURIComponent(username)}${GITHUB_API.USAGE_SUMMARY_PATH}?${query}`;
	const summaryPayload = await fetchBillingJson(summaryUrl, token);

	if (!isRecord(summaryPayload)) {
		throw new Error(COPILOT_ERROR_MESSAGES.UNEXPECTED_USAGE_REPORT);
	}

	return summaryPayload;
}

function requireConfiguredCredentials(credentials: GitHubCredentials): { username: string; pat: string } {
	const configuredCredentials = getConfiguredGitHubCredentials(credentials);
	if (!configuredCredentials) {
		throw new Error(COPILOT_ERROR_MESSAGES.CONFIGURE_CREDENTIALS);
	}
	return configuredCredentials;
}

function buildBillingMonthQuery(now: Date = new Date()): URLSearchParams {
	return new URLSearchParams({
		[GITHUB_API.YEAR_QUERY_PARAMETER]: String(now.getUTCFullYear()),
		[GITHUB_API.MONTH_QUERY_PARAMETER]: String(now.getUTCMonth() + 1),
	});
}

async function fetchBillingJson(url: string, token: string): Promise<unknown> {
	const headers: HeadersInit = {
		[GITHUB_API.ACCEPT_HEADER]: GITHUB_API.ACCEPT_VALUE,
		[GITHUB_API.API_VERSION_HEADER]: GITHUB_API.API_VERSION,
		[GITHUB_API.AUTHORIZATION_HEADER]: `${GITHUB_API.BEARER_PREFIX}${token}`,
	};

	const response = await fetch(url, {
		headers,
		signal: AbortSignal.timeout(GITHUB_API.REQUEST_TIMEOUT_MS),
	});
	if (!response.ok) {
		if (response.status === 401) {
			throw new Error(COPILOT_ERROR_MESSAGES.UNAUTHORIZED_TOKEN);
		}
		if (response.status === 403) {
			throw new Error(COPILOT_ERROR_MESSAGES.FORBIDDEN_TOKEN);
		}
		if (response.status === 404) {
			throw new Error(COPILOT_ERROR_MESSAGES.USER_OR_ENDPOINT_NOT_FOUND);
		}
		throw new Error(COPILOT_ERROR_MESSAGES.usageRequestFailed(response.status));
	}

	return response.json();
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isUsageItem(value: unknown): value is CopilotUsageItem {
	return (
		isRecord(value) &&
		typeof value.grossQuantity === "number" &&
		Number.isFinite(value.grossQuantity) &&
		typeof value.unitType === "string"
	);
}
