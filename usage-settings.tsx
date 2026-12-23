// The usage source's Settings part: a soft panel with the provider's limits (a capsule meter and a large percentage
// each), the Refresh button, and a note that the limits come from the model provider's sign-in; the one-line status
// under the thing's name. Read-only readers see the meters and no controls. Elanor's tokens only, in usage.module.css.

import { Button, Meter, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	MonitoringIcon,
	RefreshIcon,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import type {
	AnthropicKind,
	OllamaCloudKind,
	OpenCodeGoKind,
	UsageMeter,
	UsageSnapshot,
	ZaiCnKind,
	ZaiKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import {
	ANTHROPIC_SOURCE,
	OLLAMA_CLOUD_SOURCE,
	OPENCODE_GO_SOURCE,
	type SourceFace,
	ZAI_CN_SOURCE,
	ZAI_SOURCE,
} from "./sources.ts";
import styles from "./usage.module.css";

/** What the Settings part and the status line read. */
export const USAGE_READ = ["snapshot", "linked"] as const;

/** What a source's Settings part and status line receive. */
type UsageProps = ThingSettingsProps<typeof OpenCodeGoKind, typeof USAGE_READ>;

/** What a source's view receives: the held source plus which provider name and mark it belongs to. */
interface SourceViewProps {
	readonly held: UsageProps["held"];
	readonly source: SourceFace;
}

/** The status line under the thing's name in Settings, for any usage source. */
function UsageStatusView({ held, source }: SourceViewProps) {
	const { linked, snapshot } = held.data;
	const { t } = useMessages(messages);
	const name = t(source.nameKey);
	let tone: "idle" | "ok" | "warning" | "negative" = "idle";
	let text: string;
	if (!linked) {
		text = t("statusNotLinked", name);
	} else if (snapshot === null) {
		text = t("notChecked");
	} else if (snapshot.error !== null) {
		tone = "warning";
		text = t("statusError");
	} else if (snapshot.meters.some((meter) => meter.status === "rate-limited")) {
		tone = "negative";
		text = t("statusUsageLimited");
	} else {
		tone = "ok";
		text = t("statusUpdated", snapshot.checkedAt);
	}
	return (
		<span className={styles.statusLine} data-usage-status={tone}>
			<span aria-hidden className={styles.statusDot} />
			{text}
		</span>
	);
}

/** The OpenCode Go source's status line. */
export function UsageStatus({ held }: UsageProps) {
	return <UsageStatusView held={held} source={OPENCODE_GO_SOURCE} />;
}

/** The Z.AI source's status line. */
export function ZaiStatus(props: ThingSettingsProps<typeof ZaiKind, typeof USAGE_READ>) {
	return <UsageStatusView held={props.held} source={ZAI_SOURCE} />;
}

/** The Z.AI Coding CN source's status line. */
export function ZaiCnStatus(props: ThingSettingsProps<typeof ZaiCnKind, typeof USAGE_READ>) {
	return <UsageStatusView held={props.held} source={ZAI_CN_SOURCE} />;
}

/** The Ollama Cloud source's status line. */
export function OllamaCloudStatus(props: ThingSettingsProps<typeof OllamaCloudKind, typeof USAGE_READ>) {
	return <UsageStatusView held={props.held} source={OLLAMA_CLOUD_SOURCE} />;
}

/** The Anthropic source's status line. */
export function AnthropicStatus(props: ThingSettingsProps<typeof AnthropicKind, typeof USAGE_READ>) {
	return <UsageStatusView held={props.held} source={ANTHROPIC_SOURCE} />;
}

/** One source's Settings part, for any usage source. */
function UsageSettingsView({ held, readOnly, source }: SourceViewProps & { readonly readOnly: boolean }) {
	const { linked, snapshot } = held.data;
	const { t } = useMessages(messages);
	const name = t(source.nameKey);
	const manage = readOnly ? undefined : held.can.manage;
	const refreshing = useAction(held);
	const refresh = () => {
		if (manage !== undefined) void refreshing.run((ctx) => manage.refresh({}, ctx));
	};
	const limited = snapshot?.meters.some((meter) => meter.status === "rate-limited") ?? false;
	return (
		<Stack align="stretch" gap="medium" data-usage-settings="">
			<section className={styles.panel} data-usage-panel="">
				<header className={styles.header}>
					<div className={styles.identity}>
						<span aria-hidden className={styles.mark}>
							<ProviderMark kind={source.providerKind as never} name={name} size="1.5rem" />
						</span>
						<div className={styles.headingGroup}>
							<h2 className={styles.title}>{name}</h2>
							<p className={styles.subtitle}>
								{snapshot !== null && snapshot.checkedAt > 0
									? t("updated", snapshot.checkedAt)
									: linked
										? t("notChecked")
										: t("subtitle")}
							</p>
						</div>
					</div>
					<div className={styles.actions}>
						{snapshot !== null && snapshot.meters.length > 0 ? (
							<span className={styles.chip} data-tone={limited ? "negative" : "positive"}>
								<span aria-hidden className={styles.chipDot} />
								{limited ? t("statusLimited") : t("statusOk")}
							</span>
						) : null}
						{manage !== undefined && linked ? (
							<Button
								density="compact"
								hierarchy="secondary"
								iconStart={<RefreshIcon />}
								data-usage-refresh=""
								pending={refreshing.pending}
								onClick={refresh}
							>
								{t("refresh")}
							</Button>
						) : null}
					</div>
				</header>

				{snapshot !== null && snapshot.meters.length > 0 ? (
					<div className={styles.meters} data-usage-meters="">
						{snapshot.meters.map((meter) => (
							<MeterTile key={meter.id} meter={meter} />
						))}
					</div>
				) : null}

				{snapshot !== null && snapshot.error !== null ? <ErrorBanner snapshot={snapshot} /> : null}

				{snapshot === null || (snapshot.meters.length === 0 && snapshot.error === null) ? (
					<EmptyState linked={linked} provider={name} />
				) : null}

				<ErrorLine text={refreshing.error} />
			</section>
			<RowNote>{t("note", name)}</RowNote>
		</Stack>
	);
}

/** The OpenCode Go usage source's Settings part. */
export function UsageSettings({ held, readOnly }: UsageProps) {
	return <UsageSettingsView held={held} readOnly={readOnly} source={OPENCODE_GO_SOURCE} />;
}

/** The Z.AI usage source's Settings part. */
export function ZaiSettings(props: ThingSettingsProps<typeof ZaiKind, typeof USAGE_READ>) {
	return <UsageSettingsView held={props.held} readOnly={props.readOnly} source={ZAI_SOURCE} />;
}

/** The Z.AI Coding CN usage source's Settings part. */
export function ZaiCnSettings(props: ThingSettingsProps<typeof ZaiCnKind, typeof USAGE_READ>) {
	return <UsageSettingsView held={props.held} readOnly={props.readOnly} source={ZAI_CN_SOURCE} />;
}

/** The Ollama Cloud usage source's Settings part. */
export function OllamaCloudSettings(props: ThingSettingsProps<typeof OllamaCloudKind, typeof USAGE_READ>) {
	return <UsageSettingsView held={props.held} readOnly={props.readOnly} source={OLLAMA_CLOUD_SOURCE} />;
}

/** The Anthropic usage source's Settings part. */
export function AnthropicSettings(props: ThingSettingsProps<typeof AnthropicKind, typeof USAGE_READ>) {
	return <UsageSettingsView held={props.held} readOnly={props.readOnly} source={ANTHROPIC_SOURCE} />;
}

/** One limit: its label, big percentage, capsule meter and reset caption (also in the composer's usage popover). */
export function MeterTile({ meter }: { readonly meter: UsageMeter }) {
	const { t } = useMessages(messages);
	const now = Date.now();
	const semantic =
		meter.status === "rate-limited" || meter.percent >= 100
			? "negative"
			: meter.percent >= 80
				? "warning"
				: "neutral";
	const resetAt = Date.parse(meter.resetsAt);
	const remaining = Number.isNaN(resetAt) ? undefined : resetAt - now;
	const resetLabel =
		remaining === undefined ? undefined : remaining <= 60_000 ? t("resetsSoon") : t("resetsIn", remaining);
	const title = Number.isNaN(resetAt) ? undefined : t("resetsAtTitle", resetAt);
	return (
		<article className={styles.meter} data-usage-meter={meter.id}>
			<div className={styles.meterHead}>
				<span className={styles.meterLabel}>{meter.label}</span>
				{meter.status === "rate-limited" ? (
					<span className={styles.limited}>
						<span aria-hidden className={styles.limitedIcon}>
							<WarningIcon />
						</span>
						{t("limitReached")}
					</span>
				) : null}
			</div>
			<div className={styles.figure}>
				<span className={styles.percent}>{meter.percent}</span>
				<span className={styles.percentSign}>%</span>
			</div>
			<Meter.Root className={styles.meterRoot} semantic={semantic} value={meter.percent}>
				<Meter.Track className={styles.meterTrack}>
					<Meter.Indicator className={semantic === "neutral" ? styles.indicatorNeutral : styles.indicator} />
				</Meter.Track>
			</Meter.Root>
			{resetLabel === undefined ? null : (
				<p className={styles.reset} title={title}>
					{resetLabel}
				</p>
			)}
		</article>
	);
}

/** The last refresh's failure, above the last good meters it kept. */
export function ErrorBanner({ snapshot }: { readonly snapshot: UsageSnapshot }) {
	const { t } = useMessages(messages);
	if (snapshot.error === null) return null;
	return (
		<div className={styles.banner} role="alert" data-usage-error="">
			<span aria-hidden className={styles.bannerIcon}>
				<WarningIcon />
			</span>
			<div className={styles.bannerText}>
				<p className={styles.bannerTitle}>{snapshot.error}</p>
				{snapshot.meters.length > 0 ? <p className={styles.bannerNote}>{t("staleNote")}</p> : null}
			</div>
		</div>
	);
}

/** No meters yet: linked and waiting for a first Refresh, or no provider signed in yet. */
export function EmptyState({ linked, provider }: { readonly linked: boolean; readonly provider: string }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.empty} data-usage-empty={linked ? "check" : "provider"}>
			<span aria-hidden className={styles.emptyIcon}>
				<MonitoringIcon />
			</span>
			<div className={styles.emptyText}>
				<h3 className={styles.emptyTitle}>{linked ? t("emptyTitle") : t("notLinkedTitle", provider)}</h3>
				<p className={styles.emptyBody}>{linked ? t("emptyBody", provider) : t("notLinkedBody", provider)}</p>
			</div>
		</div>
	);
}
