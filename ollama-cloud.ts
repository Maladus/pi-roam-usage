// Ollama Cloud's balance endpoint: GET https://ollama.com/api/balance with the Ollama Cloud API key (the model provider
// it is signed in to, or the `apiKey` of its models.json entry, resolved by the server). It answers the account's
// remaining included usage: legacy plans carry `included.session` and `included.weekly` with `remaining_percent` and
// `resets_at`; newer plans carry `included.balance_usd`, `included.allowance_usd` and `included.period.until`. Each
// becomes a meter whose percent is what is used of the limit. Errors become safe, person-facing messages here; provider
// detail is bounded, and the key is scrubbed.

import type { UsageMeter } from "./contract.ts";
import { cleanDetail, UsageFetchError } from "./fetch-error.ts";
import { USAGE_USER_AGENT } from "./http.ts";

export { UsageFetchError };

/** Ollama Cloud's balance endpoint. */
export const OLLAMA_CLOUD_BALANCE_URL = "https://ollama.com/api/balance";

/** The request's deadline, from its start. */
const TIMEOUT_MS = 15_000;

/** A JSON object from an untrusted value. */
type Json = Readonly<Record<string, unknown>>;

/** An object from an untrusted value, or undefined. */
function record(value: unknown): Json | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

/** A finite number from an untrusted value. */
function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** A non-empty string from an untrusted value. */
function text(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

/** Uses of a limit, rounded and held between 0 and 100. */
function clampPercent(value: number): number {
	return Math.min(100, Math.max(0, Math.round(value)));
}

/** One meter: how much of `percent` is used, and when the limit resets (an ISO 8601 time, "" when unknown). */
function meterOf(id: string, label: string, used: number, resetsAt: unknown): UsageMeter {
	const percent = clampPercent(used);
	return {
		id,
		label,
		status: percent >= 100 ? "rate-limited" : "ok",
		percent,
		resetsAt: text(resetsAt) ?? "",
	};
}

/** Parses Ollama Cloud's balance answer into meters; throws `UsageFetchError` when it carries no usable meter. */
export function parseOllamaCloudBalance(body: unknown): UsageMeter[] {
	const root = record(body);
	const included = record(root?.included);
	if (root === undefined || included === undefined) {
		throw new UsageFetchError("Ollama Cloud returned an unexpected usage response.");
	}
	const meters: UsageMeter[] = [];
	// Legacy plans: a session limit and a weekly limit, each as the percent of it still left.
	const session = record(included.session);
	const sessionLeft = session === undefined ? undefined : num(session.remaining_percent);
	if (session !== undefined && sessionLeft !== undefined) {
		meters.push(meterOf("session", "Session limit", 100 - sessionLeft, session.resets_at));
	}
	const weekly = record(included.weekly);
	const weeklyLeft = weekly === undefined ? undefined : num(weekly.remaining_percent);
	if (weekly !== undefined && weeklyLeft !== undefined) {
		meters.push(meterOf("weekly", "Weekly limit", 100 - weeklyLeft, weekly.resets_at));
	}
	// Current plans: one included balance per period.
	if (meters.length === 0) {
		const allowance = num(included.allowance_usd);
		const balance = num(included.balance_usd);
		if (allowance !== undefined && balance !== undefined && allowance > 0) {
			const period = record(included.period);
			meters.push(meterOf("monthly", "Monthly limit", ((allowance - balance) / allowance) * 100, period?.until));
		}
	}
	if (meters.length === 0) throw new UsageFetchError("Ollama Cloud returned an unexpected usage response.");
	return meters;
}

/** The detail text an Ollama error body carries (`{ error }` or `{ message }`), if any. */
function errorDetail(body: unknown): string | undefined {
	const outer = record(body);
	if (outer === undefined) return undefined;
	const nested = record(outer.error);
	return text(nested?.message) ?? text(outer.error) ?? text(outer.message);
}

/** A safe failure for an API error code, mapping auth, rate-limit and server failures to fixed words. */
function apiFailure(status: number, detail: string | undefined, key: string): UsageFetchError {
	if (status === 401) {
		return new UsageFetchError("Ollama Cloud rejected your API key. Check the Ollama Cloud provider's key.");
	}
	if (status === 403) {
		const cleaned = cleanDetail(detail, key);
		return new UsageFetchError(
			cleaned === undefined
				? "This key can't read Ollama Cloud usage."
				: `This key can't read Ollama Cloud usage: ${cleaned}`,
		);
	}
	if (status === 429) return new UsageFetchError("Ollama Cloud is limiting usage checks. Try again in a moment.");
	if (status >= 500) return new UsageFetchError("Ollama Cloud is having trouble right now. Try again in a moment.");
	const cleaned = cleanDetail(detail, key);
	return new UsageFetchError(
		cleaned === undefined ? `Ollama Cloud returned an error (${status}).` : `Ollama Cloud: ${cleaned}`,
	);
}

/**
 * Fetches Ollama Cloud's usage meters with `key`. `signal` is the caller's (an aborted caller gets its abort error back,
 * never a stored failure); the request also has its own deadline.
 */
export async function fetchOllamaCloudUsage(key: string, signal?: AbortSignal): Promise<UsageMeter[]> {
	const deadline = AbortSignal.timeout(TIMEOUT_MS);
	const requestSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
	let response: Response;
	try {
		response = await fetch(OLLAMA_CLOUD_BALANCE_URL, {
			headers: {
				accept: "application/json",
				authorization: `Bearer ${key}`,
				"user-agent": USAGE_USER_AGENT,
			},
			signal: requestSignal,
		});
	} catch (error) {
		if (signal?.aborted === true) throw error;
		throw new UsageFetchError(
			error instanceof Error && error.name === "TimeoutError"
				? "Ollama Cloud didn't answer in time. Try again."
				: "Couldn't reach Ollama Cloud. Check your connection and try again.",
		);
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch (error) {
		if (signal?.aborted === true) throw error;
		if (error instanceof Error && error.name === "TimeoutError") {
			throw new UsageFetchError("Ollama Cloud didn't answer in time. Try again.");
		}
		if (!response.ok) throw apiFailure(response.status, undefined, key);
		throw new UsageFetchError("Ollama Cloud returned an unexpected usage response.");
	}
	if (!response.ok) throw apiFailure(response.status, errorDetail(body), key);
	return parseOllamaCloudBalance(body);
}
