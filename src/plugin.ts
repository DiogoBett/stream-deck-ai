import streamDeck from "@elgato/streamdeck";

import {
	CopilotCreditsAction,
	CopilotPremiumRequestsAction,
	CopilotResetDateAction,
} from "./actions/copilot-usage";
import {
	CREDENTIALS_INSPECTOR_MESSAGES,
	COPILOT_ERROR_MESSAGES,
} from "./constants.ts";
import { fetchPersonalBillingSummary } from "./github-api";
import { isValidCreditLimit, type GitHubCredentials } from "./usage-format";

const copilotCreditsAction = new CopilotCreditsAction();
const copilotPremiumRequestsAction = new CopilotPremiumRequestsAction();

streamDeck.actions.registerAction(copilotCreditsAction);
streamDeck.actions.registerAction(copilotPremiumRequestsAction);
streamDeck.actions.registerAction(new CopilotResetDateAction());

function refreshAllCopilotActions(credentials?: GitHubCredentials): void {
	copilotCreditsAction.refreshAllVisible(credentials);
	copilotPremiumRequestsAction.refreshAllVisible(credentials);
}

streamDeck.ui.onSendToPlugin(async (ev) => {
	const payload = ev.payload;
	if (!isRecord(payload) || typeof payload.type !== "string") {
		streamDeck.logger.error(COPILOT_ERROR_MESSAGES.INVALID_CREDENTIALS_REQUEST);
		return;
	}

	if (payload.type === CREDENTIALS_INSPECTOR_MESSAGES.LOAD_CREDENTIALS) {
		if (!isRequestId(payload.requestId)) {
			streamDeck.logger.error(COPILOT_ERROR_MESSAGES.INVALID_CREDENTIALS_REQUEST);
			return;
		}

		try {
			const credentials = await streamDeck.settings.getGlobalSettings<GitHubCredentials>();
			await streamDeck.ui.sendToPropertyInspector({
				type: CREDENTIALS_INSPECTOR_MESSAGES.CREDENTIALS_LOADED,
				requestId: payload.requestId,
				username: credentials.username ?? "",
				pat: credentials.pat ?? "",
				planPreset: credentials.planPreset ?? "",
				creditLimit: credentials.creditLimit ?? null,
				premiumRequestLimit: credentials.premiumRequestLimit ?? null,
			});
		} catch (error) {
			streamDeck.logger.error(COPILOT_ERROR_MESSAGES.COULD_NOT_LOAD_CREDENTIALS_FOR_INSPECTOR, error);
			await streamDeck.ui.sendToPropertyInspector({
				type: CREDENTIALS_INSPECTOR_MESSAGES.CREDENTIALS_LOAD_FAILED,
				requestId: payload.requestId,
			});
		}
		return;
	}

	if (payload.type === CREDENTIALS_INSPECTOR_MESSAGES.SAVE_CREDENTIALS) {
		if (
			!isRequestId(payload.requestId) ||
			typeof payload.username !== "string" ||
			typeof payload.pat !== "string"
		) {
			streamDeck.logger.error(COPILOT_ERROR_MESSAGES.INVALID_CREDENTIALS_REQUEST);
			return;
		}

		try {
			const existing = await streamDeck.settings.getGlobalSettings<GitHubCredentials>();
			const creditLimit = parseOptionalLimit(payload.creditLimit);
			const premiumRequestLimit = parseOptionalLimit(payload.premiumRequestLimit);
			const credentials: GitHubCredentials = {
				...existing,
				username: payload.username.trim(),
				pat: payload.pat.trim(),
				planPreset: typeof payload.planPreset === "string" ? payload.planPreset : existing.planPreset,
				creditLimit,
				premiumRequestLimit,
			};

			await streamDeck.settings.setGlobalSettings(credentials);
			refreshAllCopilotActions(credentials);

			await streamDeck.ui.sendToPropertyInspector({
				type: CREDENTIALS_INSPECTOR_MESSAGES.CREDENTIALS_SAVED,
				requestId: payload.requestId,
			});
		} catch (error) {
			streamDeck.logger.error(COPILOT_ERROR_MESSAGES.COULD_NOT_SAVE_CREDENTIALS_FROM_INSPECTOR, error);
			await streamDeck.ui.sendToPropertyInspector({
				type: CREDENTIALS_INSPECTOR_MESSAGES.CREDENTIALS_SAVE_FAILED,
				requestId: payload.requestId,
			});
		}
		return;
	}

	if (payload.type === CREDENTIALS_INSPECTOR_MESSAGES.TEST_CREDENTIALS) {
		if (
			!isRequestId(payload.requestId) ||
			typeof payload.username !== "string" ||
			typeof payload.pat !== "string"
		) {
			streamDeck.logger.error(COPILOT_ERROR_MESSAGES.INVALID_CREDENTIALS_REQUEST);
			return;
		}

		try {
			await fetchPersonalBillingSummary({
				username: payload.username.trim(),
				pat: payload.pat.trim(),
			});
			await streamDeck.ui.sendToPropertyInspector({
				type: CREDENTIALS_INSPECTOR_MESSAGES.CREDENTIALS_TESTED,
				requestId: payload.requestId,
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			streamDeck.logger.error("GitHub credentials test failed.", error);
			await streamDeck.ui.sendToPropertyInspector({
				type: CREDENTIALS_INSPECTOR_MESSAGES.CREDENTIALS_TEST_FAILED,
				requestId: payload.requestId,
				errorMessage: message,
			});
		}
	}
});

streamDeck.connect();

function parseOptionalLimit(value: unknown): number | undefined {
	return typeof value === "number" && isValidCreditLimit(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isRequestId(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value);
}
