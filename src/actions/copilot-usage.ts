import streamDeck, {
	action,
	SingletonAction,
	type DidReceiveSettingsEvent,
	type KeyDownEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import {
	COPILOT_ACTION_LABELS,
	COPILOT_ERROR_MESSAGES,
	COPILOT_RESET_REFRESH_INTERVAL_MS,
	COPILOT_TIME_FORMATS,
	COPILOT_TITLE_TEXT,
	COPILOT_USAGE_METRICS,
	COPILOT_USAGE_REFRESH_INTERVAL_MS,
	GITHUB_PAT_SETTINGS_URL,
	STREAM_DECK_ACTION_UUIDS,
} from "../constants.ts";
import { fetchPersonalCopilotUsage } from "../github-api";
import {
	formatCopilotUsageTitle,
	formatCopilotResetTitle,
	getConfiguredGitHubCredentials,
	type CopilotResetSettings,
	type CopilotTimeFormat,
	type CopilotUsageMetric,
	type GitHubCredentials,
} from "../usage-format";

abstract class CopilotUsageActionBase extends SingletonAction {
	protected abstract readonly label: string;
	protected abstract readonly metric: CopilotUsageMetric;
	private readonly visible = new Map<string, KeyDownEvent["action"]>();
	private readonly refreshTimer: NodeJS.Timeout;

	constructor() {
		super();
		streamDeck.settings.onDidReceiveGlobalSettings<GitHubCredentials>((ev) => {
			this.refreshAllVisible(ev.settings);
		});
		this.refreshTimer = setInterval(() => {
			this.refreshAllVisible();
		}, COPILOT_USAGE_REFRESH_INTERVAL_MS);
		this.refreshTimer.unref();
	}

	protected abstract getLimit(credentials: GitHubCredentials): number | undefined;

	public refreshAllVisible(credentialsOverride?: GitHubCredentials): void {
		for (const actionInstance of this.visible.values()) {
			this.refresh(actionInstance, credentialsOverride).catch((error: unknown) => {
				streamDeck.logger.error(
					COPILOT_ERROR_MESSAGES.couldNotLoadUsage(this.label),
					error,
				);
			});
		}
	}

	override async onWillAppear(ev: WillAppearEvent): Promise<void> {
		if (ev.action.isKey()) {
			this.visible.set(ev.action.id, ev.action);
			await this.refresh(ev.action);
		}
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		if (await openSetupPageIfRequired((title) => ev.action.setTitle(title))) {
			return;
		}

		await this.refresh(ev.action);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent): Promise<void> {
		if (ev.action.isKey()) {
			await this.refresh(ev.action);
		}
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.visible.delete(ev.action.id);
	}

	private async refresh(
		actionInstance: KeyDownEvent["action"],
		credentialsOverride?: GitHubCredentials,
	): Promise<void> {
		try {
			const credentials =
				credentialsOverride ??
				(await streamDeck.settings.getGlobalSettings<GitHubCredentials>());
			if (!getConfiguredGitHubCredentials(credentials)) {
				await actionInstance.setTitle(COPILOT_TITLE_TEXT.SETUP_REQUIRED);
				return;
			}

			await actionInstance.setTitle(
				`${this.label}${COPILOT_TITLE_TEXT.LINE_BREAK}${COPILOT_TITLE_TEXT.LOADING}`,
			);
			const used = await fetchPersonalCopilotUsage(credentials, this.metric);
			await actionInstance.setTitle(
				formatCopilotUsageTitle(used, this.label, this.getLimit(credentials)),
			);
		} catch (error) {
			streamDeck.logger.error(COPILOT_ERROR_MESSAGES.couldNotLoadUsage(this.label), error);
			await actionInstance.setTitle(
				`${this.label}${COPILOT_TITLE_TEXT.LINE_BREAK}${COPILOT_TITLE_TEXT.CHECK_SETUP}`,
			);
		}
	}
}

@action({ UUID: STREAM_DECK_ACTION_UUIDS.COPILOT_CREDITS })
export class CopilotCreditsAction extends CopilotUsageActionBase {
	protected readonly label = COPILOT_ACTION_LABELS.CREDITS;
	protected readonly metric = COPILOT_USAGE_METRICS.AI_CREDIT;

	protected override getLimit(credentials: GitHubCredentials): number | undefined {
		return credentials.creditLimit;
	}
}

@action({ UUID: STREAM_DECK_ACTION_UUIDS.COPILOT_PREMIUM_REQUESTS })
export class CopilotPremiumRequestsAction extends CopilotUsageActionBase {
	protected readonly label = COPILOT_ACTION_LABELS.PREMIUM_REQUESTS;
	protected readonly metric = COPILOT_USAGE_METRICS.PREMIUM_REQUEST;

	protected override getLimit(credentials: GitHubCredentials): number | undefined {
		return credentials.premiumRequestLimit;
	}
}

async function openSetupPageIfRequired(setTitle: (title: string) => Promise<void>): Promise<boolean> {
	let credentials: GitHubCredentials;
	try {
		credentials = await streamDeck.settings.getGlobalSettings<GitHubCredentials>();
	} catch (error) {
		streamDeck.logger.error(
			COPILOT_ERROR_MESSAGES.COULD_NOT_CHECK_CREDENTIALS_BEFORE_SETUP,
			error,
		);
		return false;
	}

	if (getConfiguredGitHubCredentials(credentials)) {
		return false;
	}

	await setTitle(COPILOT_TITLE_TEXT.SETUP_REQUIRED);
	try {
		await streamDeck.system.openUrl(GITHUB_PAT_SETTINGS_URL);
	} catch (error) {
		streamDeck.logger.error(COPILOT_ERROR_MESSAGES.COULD_NOT_OPEN_PAT_SETTINGS, error);
	}
	return true;
}

@action({ UUID: STREAM_DECK_ACTION_UUIDS.COPILOT_RESET })
export class CopilotResetDateAction extends SingletonAction<CopilotResetSettings> {
	private readonly visible = new Map<
		string,
		{ action: KeyDownEvent<CopilotResetSettings>["action"]; settings: CopilotResetSettings }
	>();
	private readonly refreshTimer: NodeJS.Timeout;

	constructor() {
		super();
		this.refreshTimer = setInterval(() => {
			for (const { action: actionInstance, settings } of this.visible.values()) {
				this.refresh(actionInstance, settings).catch((error: unknown) => {
					streamDeck.logger.error(COPILOT_ERROR_MESSAGES.COULD_NOT_REFRESH_RESET_COUNTDOWN, error);
				});
			}
		}, COPILOT_RESET_REFRESH_INTERVAL_MS);
		this.refreshTimer.unref();
	}

	override async onWillAppear(ev: WillAppearEvent<CopilotResetSettings>): Promise<void> {
		if (!ev.action.isKey()) {
			return;
		}
		this.visible.set(ev.action.id, { action: ev.action, settings: ev.payload.settings });
		await this.refresh(ev.action, ev.payload.settings);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<CopilotResetSettings>): Promise<void> {
		if (!ev.action.isKey()) {
			return;
		}
		this.visible.set(ev.action.id, { action: ev.action, settings: ev.payload.settings });
		await this.refresh(ev.action, ev.payload.settings);
	}

	override async onKeyDown(ev: KeyDownEvent<CopilotResetSettings>): Promise<void> {
		if (!ev.action.isKey()) {
			return;
		}
		const timeFormat: CopilotTimeFormat =
			ev.payload.settings.timeFormat === COPILOT_TIME_FORMATS.TWELVE_HOUR
				? COPILOT_TIME_FORMATS.TWENTY_FOUR_HOUR
				: COPILOT_TIME_FORMATS.TWELVE_HOUR;
		const settings = { ...ev.payload.settings, timeFormat };
		this.visible.set(ev.action.id, { action: ev.action, settings });
		await ev.action.setSettings(settings);
		await this.refresh(ev.action, settings);
	}

	override onWillDisappear(ev: WillDisappearEvent<CopilotResetSettings>): void {
		this.visible.delete(ev.action.id);
	}

	private async refresh(
		actionInstance: KeyDownEvent<CopilotResetSettings>["action"],
		settings: CopilotResetSettings,
	): Promise<void> {
		await actionInstance.setTitle(
			formatCopilotResetTitle(
				new Date(),
				settings.timeFormat ?? COPILOT_TIME_FORMATS.TWENTY_FOUR_HOUR,
			),
		);
	}
}

