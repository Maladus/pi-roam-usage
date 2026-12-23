// OpenCode Go's usage endpoint: GET https://opencode.ai/inference/go/v1/usage with the OpenCode Go key (the model
// provider's sign-in, resolved by the server). It answers
// one meter per limit (`rolling` for the 5-hour limit, `weekly`, `monthly`), each `{ status, percent, resetsAt }`.
// Errors are turned into safe, person-facing messages here; nothing from the request (above all the key) is included.

import type { UsageMeter } from "./contract.ts";
import { UsageFetchError } from "./fetch-error.ts";
import { USAGE_USER_AGENT } from "./http.ts";

export { UsageFetchError };

/** OpenCode Go's usage endpoint. */
export const OPENCODE_GO_USAGE_URL = "https://opencode.ai/inference/go/v1/usage";

/** The request's deadline, from its start. */
const TIMEOUT_MS = 15_000;

/** OpenCode Go's meters in the order shown, with the label each has in Pi. */
const METERS: readonly (readonly [id: string, label: string])[] = [
	["rolling", "5-hour limit"],
	["weekly", "Weekly limit"],
	["monthly", "Monthly limit"],
];

/** The message of an OpenCode error body (`{ error: { message } }`, `{ error }` or `{ message }`), if any. */
function errorDetail(body: unknown): string | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const record = body as Record<string, unknown>;
	const nested = record.error;
	if (typeof nested === "object" && nested !== null) {
		const message = (nested as Record<string, unknown>).message;
		if (typeof message === "string" && message.trim() !== "") return message.trim().slice(0, 300);
	}
	if (typeof nested === "string" && nested.trim() !== "") return nested.trim().slice(0, 300);
	if (typeof record.message === "string" && record.message.trim() !== "") return record.message.trim().slice(0, 300);
	return undefined;
}

/** One raw meter as a `UsageMeter` (`undefined`: absent or malformed, left out). */
function meterOf(id: string, label: string, raw: unknown): UsageMeter | undefined {
	if (typeof raw !== "object" || raw === null) return undefined;
	const { status, percent, resetsAt } = raw as Record<string, unknown>;
	if (typeof percent !== "number" || !Number.isFinite(percent)) return undefined;
	if (typeof resetsAt !== "string" || resetsAt === "") return undefined;
	return {
		id,
		label,
		status: status === "rate-limited" ? "rate-limited" : "ok",
		percent: Math.min(100, Math.max(0, Math.round(percent))),
		resetsAt,
	};
}

/** Parses OpenCode Go's usage answer; throws `UsageFetchError` when it carries no usable meter. */
export function parseOpenCodeGoUsage(body: unknown): UsageMeter[] {
	const usage = typeof body === "object" && body !== null ? (body as Record<string, unknown>).usage : undefined;
	if (typeof usage !== "object" || usage === null) {
		throw new UsageFetchError("OpenCode returned an unexpected usage response.");
	}
	const raw = usage as Record<string, unknown>;
	const meters = METERS.flatMap(([id, label]) => {
		const meter = meterOf(id, label, raw[id]);
		return meter === undefined ? [] : [meter];
	});
	if (meters.length === 0) throw new UsageFetchError("OpenCode returned an unexpected usage response.");
	return meters;
}

/**
 * Fetches the OpenCode Go usage meters with `key`. `signal` is the caller's (an aborted caller gets its abort error
 * back, never a stored failure); the request also has its own deadline.
 */
export async function fetchOpenCodeGoUsage(key: string, signal?: AbortSignal): Promise<UsageMeter[]> {
	const deadline = AbortSignal.timeout(TIMEOUT_MS);
	const requestSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
	let response: Response;
	try {
		response = await fetch(OPENCODE_GO_USAGE_URL, {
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
				? "OpenCode didn't answer in time. Try again."
				: "Couldn't reach OpenCode. Check your connection and try again.",
		);
	}
	if (!response.ok) {
		let body: unknown;
		try {
			body = await response.json();
		} catch {
			body = undefined;
		}
		const detail = errorDetail(body);
		if (response.status === 401) {
			throw new UsageFetchError("OpenCode rejected your OpenCode Go key. Check your sign-in in Settings.");
		}
		if (response.status === 403) {
			throw new UsageFetchError(
				detail === undefined
					? "This key doesn't include an OpenCode Go subscription."
					: `This key can't read OpenCode Go usage: ${detail}`,
			);
		}
		if (response.status >= 500) {
			throw new UsageFetchError("OpenCode is having trouble right now. Try again in a moment.");
		}
		throw new UsageFetchError(
			detail === undefined ? `OpenCode returned an error (${response.status}).` : `OpenCode: ${detail}`,
		);
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch (error) {
		if (signal?.aborted === true) throw error;
		throw new UsageFetchError("OpenCode returned an unexpected usage response.");
	}
	return parseOpenCodeGoUsage(body);
}
