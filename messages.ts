// The usage plugin's texts people read: its kind's and meters' labels, ticks, empty states and status line.

import { formatNumber, formatTime } from "@earendil-works/pi-roam/v1";
import { usagePlugin } from "./plugin.ts";

/** How a check's time shows: date and time, in the reader's locale. */
const UPDATED: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

/** How a reset time shows as a title: date and time, in the reader's locale. */
const RESET: Intl.DateTimeFormatOptions = { dateStyle: "full", timeStyle: "short" };

/** One unit's long name, used by `remaining`. */
const DAYS: Intl.NumberFormatOptions = { style: "unit", unit: "day", unitDisplay: "long" };
const HOURS: Intl.NumberFormatOptions = { style: "unit", unit: "hour", unitDisplay: "long" };
const MINUTES: Intl.NumberFormatOptions = { style: "unit", unit: "minute", unitDisplay: "long" };

/** How long until a reset, in the largest whole unit: "2 days", "4 hours", "12 minutes". */
function remaining(ms: number): string {
	if (ms >= 86_400_000) return formatNumber(Math.floor(ms / 86_400_000), DAYS);
	if (ms >= 3_600_000) return formatNumber(Math.floor(ms / 3_600_000), HOURS);
	return formatNumber(Math.max(1, Math.floor(ms / 60_000)), MINUTES);
}

/** The usage plugin's texts, by key. */
export const messages = usagePlugin.messages({
	en: {
		kindTitle: "Usage",
		heading: "Usage",
		openCodeGo: "OpenCode Go",
		zai: "Z.AI",
		zaiCn: "Z.AI Coding CN",
		ollamaCloud: "Ollama Cloud",
		anthropic: "Anthropic",
		subtitle: "Usage limits",
		tickRead: "See usage",
		tickManage: "Refresh usage",
		// The panel.
		refresh: "Refresh",
		refreshUsage: "Refresh usage",
		refreshPending: "Checking…",
		statusOk: "Within limits",
		statusLimited: "Limit reached",
		updated: (at: number) => `Updated ${formatTime(at, UPDATED)}`,
		notChecked: "Not checked yet",
		resetsIn: (ms: number) => `Resets in ${remaining(ms)}`,
		resetsSoon: "Resets soon",
		resetsAtTitle: (at: number) => `Resets ${formatTime(at, RESET)}`,
		limitReached: "Limit reached",
		// Empty, error and note texts.
		emptyTitle: "No usage checked yet",
		emptyBody: (provider: string) => `Choose Refresh to check your ${provider} limits.`,
		notLinkedTitle: (provider: string) => `Connect ${provider} to see your usage`,
		notLinkedBody: (provider: string) =>
			`Add ${provider} as a model provider in Settings and sign in. Pi reads your subscription limits from that sign-in.`,
		note: (provider: string) => `Uses the ${provider} provider you're signed in to. No separate API key is needed.`,
		staleNote: "Showing the last successful check.",
		// The composer footer's usage pill and its popover.
		pillName: (provider: string) => `${provider} usage`,
		popoverTitle: (provider: string) => `${provider} usage`,
		openSettings: "Open settings",
		loadingUsage: "Checking usage…",
		// Status line under the thing's name in Settings.
		statusNotLinked: (provider: string) => `${provider} isn't connected`,
		statusError: "Couldn't refresh usage",
		statusUsageLimited: "Usage limit reached",
		statusUpdated: (at: number) => `Updated ${formatTime(at, UPDATED)}`,
	},
});
