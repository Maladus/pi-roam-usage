// The composer footer's usage pill: while the conversation's model uses a supported provider (OpenCode Go, Z.AI,
// Ollama Cloud or Anthropic), a quiet button on the figures' row opens the usage source's meters on hover (or a press
// toggles them), reading the same snapshot its Settings face shows, so a person's limits are one hover from where
// they write. A source lives at Pi or next to a login in a project or session, and reads the nearest login at or above
// its own place: the pill picks the source that reads the chosen model's provider (the one closest below it, before
// the next deeper login of the kind). It draws nothing for another provider's model, when no source reads the chosen
// login (one above is overridden by a nearer source for another login), outside a conversation, or before the things
// and the choice load: these meters are the subscription's, not the model's cost beside them.

import { Button, Link } from "@earendil-works/elanor-react";
import type { IdOf, ThingId, ThingListRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	type Hold,
	MonitoringIcon,
	Popover,
	RefreshIcon,
	RowNote,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	usePopup,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { AnthropicKind, OllamaCloudKind, OpenCodeGoKind, ZaiCnKind, ZaiKind } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	ANTHROPIC_SOURCE,
	OLLAMA_CLOUD_SOURCE,
	OPENCODE_GO_SOURCE,
	SOURCES,
	type SourceFace,
	ZAI_CN_SOURCE,
	ZAI_SOURCE,
} from "./sources.ts";
import styles from "./usage.module.css";
import { EmptyState, ErrorBanner, MeterTile, USAGE_READ } from "./usage-settings.tsx";

/** What the pill reads of a conversation's choice: its model. */
const MODEL = ["model"] as const;

/** Any source's held usage thing; all sources implement the same interface. */
type AnyUsageHeld =
	| Hold<typeof OpenCodeGoKind.contract, typeof USAGE_READ>
	| Hold<typeof ZaiKind.contract, typeof USAGE_READ>
	| Hold<typeof ZaiCnKind.contract, typeof USAGE_READ>
	| Hold<typeof OllamaCloudKind.contract, typeof USAGE_READ>
	| Hold<typeof AnthropicKind.contract, typeof USAGE_READ>;

/** The composer footer's usage pill (see the file's head). */
export function UsagePill({ where }: ComposerButtonProps) {
	// Every thing on the composer's path: the model providers there and the usage sources seeded at Pi, in one list.
	const listed = useThings(where.workspace);
	const rows = listed.kind === "ready" ? listed.rows : undefined;
	// This conversation's model (its own, else the session's for the main one): what the picker beside the pill shows.
	const choice = useHeld(
		ConversationChoice,
		where.session === undefined || where.conversation === undefined
			? undefined
			: { session: where.session, conversation: where.conversation },
		MODEL,
	);
	const model = choice.kind === "ready" ? choice.held.data.model : undefined;
	const chosenRow =
		model === null || model === undefined ? undefined : rows?.find((row) => row.thing === model.provider);
	const chosenSource =
		chosenRow === undefined
			? undefined
			: SOURCES.find(
					(face) =>
						face.providerKind === chosenRow.kind && (face.matches === undefined || face.matches(chosenRow)),
				);
	if (chosenRow === undefined || chosenSource === undefined || rows === undefined) return null;
	const source = sourceReading(chosenRow, chosenSource, rows);
	if (source === undefined) return null;
	// Where it lives: a row coming from a workspace above, else the composer's own.
	return <UsagePopover thing={source.thing} workspace={source.from ?? where.workspace} source={chosenSource} />;
}

/**
 * The usage source that reads provider `chosen`: a source looks up from its own workspace, the nearest provider of
 * its kind winning, so the sources that read `chosen` are those at its level (same workspace) or below it, up to the
 * next deeper provider. The one closest to `chosen` (smallest level) is shown; none there: none reads its login.
 */
export function sourceReading(
	chosen: ThingListRow,
	face: SourceFace,
	rows: readonly ThingListRow[],
): ThingListRow | undefined {
	const readsKind = (row: ThingListRow): boolean =>
		(face.matches === undefined || face.matches(row)) && row.letIn && !row.hidden;
	const nextDeeper = rows
		.filter((row) => row.kind === chosen.kind && readsKind(row) && row.level > chosen.level)
		.reduce((at, row) => Math.min(at, row.level), Number.POSITIVE_INFINITY);
	return rows
		.filter((row) => row.kind === face.kind && readsKind(row) && row.level >= chosen.level && row.level < nextDeeper)
		.sort((a, b) => a.level - b.level)[0];
}

/** The pill and its popover: a hover or a press opens the meters, and the way to the Settings face is below them. */
function UsagePopover({
	thing,
	workspace,
	source,
}: {
	readonly thing: ThingId;
	readonly workspace: WorkspaceId;
	readonly source: SourceFace;
}) {
	const { t } = useMessages(messages);
	const name = t(source.nameKey);
	const popup = usePopup();
	const links = useLinks();
	return (
		<Popover.Root popup={popup}>
			{/* Hover opens it and a press toggles it: a touch screen has no hover, a mouse has both. */}
			<Popover.Trigger
				aria-label={t("pillName", name)}
				className={styles.pill}
				closeDelay={80}
				data-usage-pill=""
				delay={150}
				openOnHover
			>
				<MonitoringIcon />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={4}>
					<Popover.Popup className={styles.popover} data-usage-popover="">
						<Popover.Title className={styles.popoverTitle}>{t("popoverTitle", name)}</Popover.Title>
						<UsagePanel thing={thing} workspace={workspace} source={source} />
						<Link href={links.href({ kind: "thing", workspace, thing }, { kind: "settings" })}>
							{t("openSettings")}
						</Link>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** Picks the concrete kind's hook for the source; each child calls its hook unconditionally. */
function UsagePanel({
	thing,
	workspace,
	source,
}: {
	readonly thing: ThingId;
	readonly workspace: WorkspaceId;
	readonly source: SourceFace;
}) {
	if (source.id === "opencode-go") return <OpenCodeGoUsagePanel thing={thing} workspace={workspace} />;
	if (source.id === "zai") return <ZaiUsagePanel thing={thing} workspace={workspace} />;
	if (source.id === "ollama-cloud") return <OllamaCloudUsagePanel thing={thing} workspace={workspace} />;
	if (source.id === "anthropic") return <AnthropicUsagePanel thing={thing} workspace={workspace} />;
	return <ZaiCnUsagePanel thing={thing} workspace={workspace} />;
}

/** The OpenCode Go source's panel. */
function OpenCodeGoUsagePanel({ thing, workspace }: { readonly thing: ThingId; readonly workspace: WorkspaceId }) {
	const held = useThing(OpenCodeGoKind, workspace, thing as IdOf<typeof OpenCodeGoKind>, USAGE_READ);
	return <UsagePanelView held={held} source={OPENCODE_GO_SOURCE} />;
}

/** The Z.AI source's panel. */
function ZaiUsagePanel({ thing, workspace }: { readonly thing: ThingId; readonly workspace: WorkspaceId }) {
	const held = useThing(ZaiKind, workspace, thing as IdOf<typeof ZaiKind>, USAGE_READ);
	return <UsagePanelView held={held} source={ZAI_SOURCE} />;
}

/** The Z.AI Coding CN source's panel. */
function ZaiCnUsagePanel({ thing, workspace }: { readonly thing: ThingId; readonly workspace: WorkspaceId }) {
	const held = useThing(ZaiCnKind, workspace, thing as IdOf<typeof ZaiCnKind>, USAGE_READ);
	return <UsagePanelView held={held} source={ZAI_CN_SOURCE} />;
}

/** The Ollama Cloud source's panel. */
function OllamaCloudUsagePanel({ thing, workspace }: { readonly thing: ThingId; readonly workspace: WorkspaceId }) {
	const held = useThing(OllamaCloudKind, workspace, thing as IdOf<typeof OllamaCloudKind>, USAGE_READ);
	return <UsagePanelView held={held} source={OLLAMA_CLOUD_SOURCE} />;
}

/** The Anthropic source's panel. */
function AnthropicUsagePanel({ thing, workspace }: { readonly thing: ThingId; readonly workspace: WorkspaceId }) {
	const held = useThing(AnthropicKind, workspace, thing as IdOf<typeof AnthropicKind>, USAGE_READ);
	return <UsagePanelView held={held} source={ANTHROPIC_SOURCE} />;
}

/** The usage source in the popover: its meters, the last failure, Refresh for a manager, and its status. */
function UsagePanelView({ held, source }: { readonly held: AnyUsageHeld; readonly source: SourceFace }) {
	const { t } = useMessages(messages);
	const name = t(source.nameKey);
	// The calls of the held source (none while it loads): the same action its Settings face runs Refresh with.
	const refreshing = useAction(held.kind === "ready" ? held.held : undefined);
	if (held.kind !== "ready") {
		return <RowNote>{held.kind === "failed" ? held.error : t("loadingUsage")}</RowNote>;
	}
	const { linked, snapshot } = held.held.data;
	const manage = held.held.can.manage;
	const meters = snapshot?.meters ?? [];
	return (
		<>
			{meters.length > 0 ? (
				<div className={styles.popoverMeters} data-usage-popover-meters="">
					{meters.map((meter) => (
						<MeterTile key={meter.id} meter={meter} />
					))}
				</div>
			) : null}
			{snapshot === null ? <EmptyState linked={linked} provider={name} /> : null}
			{snapshot !== null ? <ErrorBanner snapshot={snapshot} /> : null}
			{linked && snapshot !== null && snapshot.checkedAt > 0 ? (
				<RowNote>{t("updated", snapshot.checkedAt)}</RowNote>
			) : null}
			{manage !== undefined && linked ? (
				<Button
					density="compact"
					hierarchy="secondary"
					iconStart={<RefreshIcon />}
					data-usage-refresh=""
					onClick={() => void refreshing.run((ctx) => manage.refresh({}, ctx))}
					pending={refreshing.pending}
				>
					{t("refresh")}
				</Button>
			) : null}
			<ErrorLine text={refreshing.error} />
		</>
	);
}
