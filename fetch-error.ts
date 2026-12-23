// A refresh failure whose message is safe to show a person: providers' raw errors and keys never pass through it.

/** A refresh failure whose message is safe to show a person. */
export class UsageFetchError extends Error {}

/** The greatest length of a provider's error detail kept in a safe message. */
const DETAIL_LIMIT = 300;

/** Cleans a provider's detail for a person: single-line, key-scrubbed, then bounded so a key cannot straddle the cap. */
export function cleanDetail(detail: string | undefined, key?: string): string | undefined {
	if (detail === undefined) return undefined;
	let cleaned = detail.replace(/\s+/g, " ").trim();
	if (key !== undefined && key !== "") cleaned = cleaned.replaceAll(key, "[redacted]");
	cleaned = cleaned.slice(0, DETAIL_LIMIT);
	return cleaned === "" ? undefined : cleaned;
}
