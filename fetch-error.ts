// A refresh failure whose message is safe to show a person: providers' raw errors and keys never pass through it.

/** A refresh failure whose message is safe to show a person. */
export class UsageFetchError extends Error {}
