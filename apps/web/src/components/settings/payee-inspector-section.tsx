import { useId } from "react";

/** One titled block of the Payee Inspector. */
export function PayeeInspectorSection({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}) {
	const headingId = useId();
	return (
		<section aria-labelledby={headingId} className="space-y-2 border-t pt-4">
			<h3 id={headingId} className="text-sm font-medium">
				{title}
			</h3>
			{children}
		</section>
	);
}
