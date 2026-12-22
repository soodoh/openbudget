import { createFileRoute } from "@tanstack/react-router";

import { InviteRedeemer } from "@/components/invite/invite-redeemer";
import { getSession } from "@/lib/auth-session";

/**
 * A Shareable Invite Link. It sits outside the authenticated layout so a
 * signed-out visitor can sign in or register first, then come back and join.
 */
export const Route = createFileRoute("/invite/$token")({
	beforeLoad: async () => ({ session: await getSession() }),
	component: InvitePage,
});

function InvitePage(): React.ReactElement {
	const { token } = Route.useParams();
	const { session } = Route.useRouteContext();
	return (
		<InviteRedeemer token={token} signedInAs={session?.user.name ?? null} />
	);
}
