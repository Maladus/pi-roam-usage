// The usage plugin on the page: the usage-source interface's heading, each seeded source's Settings face (no view of
// its own: its face is the panel and the note that it reads the model provider's sign-in), its pill in the composer's
// footer and the texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { interfaceHeading, MonitoringIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { AnthropicKind, OllamaCloudKind, OpenCodeGoKind, UsageSource, ZaiCnKind, ZaiKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { usagePlugin } from "./plugin.ts";
import { UsagePill } from "./usage-pill.tsx";
import {
	AnthropicSettings,
	AnthropicStatus,
	OllamaCloudSettings,
	OllamaCloudStatus,
	USAGE_READ,
	UsageSettings,
	UsageStatus,
	ZaiCnSettings,
	ZaiCnStatus,
	ZaiSettings,
	ZaiStatus,
} from "./usage-settings.tsx";

export default defineFacet((_host, self) => {
	interfaceHeading(self, UsageSource, {
		title: messages.message("heading"),
		icon: MonitoringIcon,
		face: { share: false },
	});
	thingPage(self, OpenCodeGoKind, {
		title: messages.message("openCodeGo"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: UsageSettings, read: USAGE_READ },
		status: { component: UsageStatus, read: USAGE_READ },
	});
	thingPage(self, ZaiKind, {
		title: messages.message("zai"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: ZaiSettings, read: USAGE_READ },
		status: { component: ZaiStatus, read: USAGE_READ },
	});
	thingPage(self, ZaiCnKind, {
		title: messages.message("zaiCn"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: ZaiCnSettings, read: USAGE_READ },
		status: { component: ZaiCnStatus, read: USAGE_READ },
	});
	thingPage(self, OllamaCloudKind, {
		title: messages.message("ollamaCloud"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: OllamaCloudSettings, read: USAGE_READ },
		status: { component: OllamaCloudStatus, read: USAGE_READ },
	});
	thingPage(self, AnthropicKind, {
		title: messages.message("anthropic"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: AnthropicSettings, read: USAGE_READ },
		status: { component: AnthropicStatus, read: USAGE_READ },
	});
	// The pill on the composer's figures row, in a session where a supported provider's model is chosen (usage-pill.tsx).
	composerPart(self, { slot: "footer", part: usagePlugin.id("usage-pill"), component: UsagePill });
	self.contribute(Translations, messages.translations);
});
