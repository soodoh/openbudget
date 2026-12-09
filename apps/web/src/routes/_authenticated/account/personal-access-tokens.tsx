import { createFileRoute } from "@tanstack/react-router";
import { PersonalAccessTokensSettings } from "@/components/settings/personal-access-tokens-settings";

export const Route = createFileRoute(
	"/_authenticated/account/personal-access-tokens",
)({ component: AccountSettingsPage });

function AccountSettingsPage(): React.ReactElement {
	return (
		<div className="space-y-6">
			<div>
				<h1 className="text-2xl font-semibold">Account Settings</h1>
				<p className="text-sm text-muted-foreground">
					Settings for your own account, across every Budget.
				</p>
			</div>
			<PersonalAccessTokensSettings />
		</div>
	);
}
