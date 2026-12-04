/**
 * THROWAWAY PROTOTYPE ROUTE — do not merge to main.
 * Transaction Rules builder UI prototype hosted on `/prototype/transaction-rules`.
 * Now focused on three spacious Variant C Editor layouts (`C1`, `C2`, `C3`)
 * alongside original Variants `A` and `B` for comparison.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
	PrototypeSwitcher,
	type PrototypeVariantOption,
} from "@/components/prototype/prototype-switcher";
import { useRulesPrototypeState } from "@/components/rules/prototype-rules-data";
import { PrototypeRulesChrome } from "@/components/rules/prototype-rules-shared";
import { RulesVariantA } from "@/components/rules/prototype-rules-variant-a";
import { RulesVariantB } from "@/components/rules/prototype-rules-variant-b";
import {
	RulesVariantC,
	type VariantCEditorLayout,
} from "@/components/rules/prototype-rules-variant-c";

type VariantKey = "C1" | "C2" | "C3" | "A" | "B";

const VARIANTS: readonly PrototypeVariantOption<VariantKey>[] = [
	{ key: "C1", name: "C · Full-Page Split" },
	{ key: "C2", name: "C · Wide 92vw Drawer" },
	{ key: "C3", name: "C · Top IF|THEN + Bottom Diff" },
	{ key: "A", name: "Master-Detail" },
	{ key: "B", name: "Pipeline Accordions" },
];

function parseVariant(raw: unknown): VariantKey {
	if (raw === "C") return "C1";
	if (
		raw === "C1" ||
		raw === "C2" ||
		raw === "C3" ||
		raw === "A" ||
		raw === "B"
	)
		return raw;
	return "C1";
}

function getCEditorLayout(variant: VariantKey): VariantCEditorLayout {
	if (variant === "C2") return "wide-sheet";
	if (variant === "C3") return "top-bottom";
	return "page-split";
}

export const Route = createFileRoute("/prototype/transaction-rules")({
	validateSearch: (search: Record<string, unknown>) => ({
		variant: parseVariant(search.variant),
	}),
	component: TransactionRulesPrototypePage,
});

function TransactionRulesPrototypePage(): React.ReactElement {
	const { variant } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const { state, computed, actions } = useRulesPrototypeState();
	// Keep editor open state shared across C1 / C2 / C3 so cycling compares them directly!
	const [cEditorOpen, setCEditorOpen] = useState(false);

	function handleSelectVariant(next: VariantKey) {
		void navigate({
			search: { variant: next },
			replace: true,
		});
	}

	return (
		<PrototypeRulesChrome state={state} actions={actions}>
			{variant === "A" && (
				<RulesVariantA state={state} computed={computed} actions={actions} />
			)}
			{variant === "B" && (
				<RulesVariantB state={state} computed={computed} actions={actions} />
			)}
			{(variant === "C1" || variant === "C2" || variant === "C3") && (
				<RulesVariantC
					state={state}
					computed={computed}
					actions={actions}
					editorLayout={getCEditorLayout(variant)}
					editorOpen={cEditorOpen}
					onEditorOpenChange={setCEditorOpen}
				/>
			)}
			<PrototypeSwitcher
				variants={VARIANTS}
				current={variant}
				onSelect={handleSelectVariant}
			/>
		</PrototypeRulesChrome>
	);
}
