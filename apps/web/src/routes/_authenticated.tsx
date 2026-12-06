import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { getSession } from "@/lib/auth-session";

export const Route = createFileRoute("/_authenticated")({
	beforeLoad: async () => {
		const session = await getSession();

		if (!session) {
			throw redirect({ to: "/login" });
		}

		return { session };
	},
	component: AuthenticatedLayout,
});

function AuthenticatedLayout(): React.ReactElement {
	const { session } = Route.useRouteContext();

	return (
		<AppShell
			key={session.user.id}
			user={session.user}
			initialHideAmounts={session.hideAmounts}
			initialDifferentiateWithoutColor={session.differentiateWithoutColor}
		>
			<Outlet />
		</AppShell>
	);
}
