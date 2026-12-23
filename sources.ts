// The usage sources this plugin shows in its faces: each one's kind name, the built-in model provider whose sign-in
// reads its usage, and the message key for its name. Shared by the server and the page so both agree on what a source
// reads.

import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { OpenCodeGoKind, ZaiCnKind, ZaiKind } from "./contract.ts";

/** The message key holding a source's name. */
export type SourceNameKey = "openCodeGo" | "zai" | "zaiCn";

/** What the faces and the server need to know about one usage source. */
export interface SourceFace {
	/** Its kind's short name under this plugin (`<plugin id>.<id>`). */
	readonly id: "opencode-go" | "zai" | "zai-coding-cn";
	/** Its thing kind's full name. */
	readonly kind: string;
	/** Its name's message key. */
	readonly nameKey: SourceNameKey;
	/** The built-in model provider kind (pi-ai id) whose sign-in reads its usage. */
	readonly providerType: "opencode-go" | "zai" | "zai-coding-cn";
	/** That provider kind's full name at Pi. */
	readonly providerKind: string;
}

/** The OpenCode Go usage source. */
export const OPENCODE_GO_SOURCE: SourceFace = {
	id: "opencode-go",
	kind: OpenCodeGoKind.name,
	nameKey: "openCodeGo",
	providerType: "opencode-go",
	providerKind: builtInKindOf("opencode-go")?.name ?? "pi.providers.opencode-go",
};

/** The Z.AI (international) usage source. */
export const ZAI_SOURCE: SourceFace = {
	id: "zai",
	kind: ZaiKind.name,
	nameKey: "zai",
	providerType: "zai",
	providerKind: builtInKindOf("zai")?.name ?? "pi.providers.zai",
};

/** The Z.AI Coding CN (BigModel) usage source. */
export const ZAI_CN_SOURCE: SourceFace = {
	id: "zai-coding-cn",
	kind: ZaiCnKind.name,
	nameKey: "zaiCn",
	providerType: "zai-coding-cn",
	providerKind: builtInKindOf("zai-coding-cn")?.name ?? "pi.providers.zai-coding-cn",
};

/** All usage sources, in the order their faces list them. */
export const SOURCES: readonly SourceFace[] = [OPENCODE_GO_SOURCE, ZAI_SOURCE, ZAI_CN_SOURCE];
