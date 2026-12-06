import { createContext, useContext, useState } from "react";
import { saveDisplayPreference } from "./save-display-preference";

const DifferentiateWithoutColorContext = createContext(false);

export function DifferentiateWithoutColorProvider({
	value,
	children,
}: {
	value: boolean;
	children: React.ReactNode;
}) {
	return (
		<DifferentiateWithoutColorContext value={value}>
			{children}
		</DifferentiateWithoutColorContext>
	);
}

export function useDifferentiateWithoutColor(): boolean {
	return useContext(DifferentiateWithoutColorContext);
}

export function useDifferentiateWithoutColorPreference(initialValue: boolean) {
	const [enabled, setEnabled] = useState(initialValue);
	const [saving, setSaving] = useState(false);
	const [saveFailed, setSaveFailed] = useState(false);

	async function toggle() {
		if (saving) return;
		const next = !enabled;
		setSaving(true);
		setSaveFailed(false);
		try {
			await saveDisplayPreference("differentiateWithoutColor", next);
			setEnabled(next);
		} catch {
			setSaveFailed(true);
		} finally {
			setSaving(false);
		}
	}

	return { enabled, saving, saveFailed, toggle };
}
