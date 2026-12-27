import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { authClient } from "@/lib/auth-client";
import type {
	EnabledSocialProviders,
	SocialProvider,
} from "@/lib/social-providers";

const PROVIDERS: readonly { id: SocialProvider; name: string }[] = [
	{ id: "google", name: "Google" },
	{ id: "github", name: "GitHub" },
];

/**
 * The "OR" separator and one button per configured provider; nothing when
 * none is. `onError` gets "" when an attempt starts, then any failure.
 */
export function SocialLogin({
	providers,
	callbackURL,
	onError,
}: {
	providers: EnabledSocialProviders;
	callbackURL: string;
	onError: (message: string) => void;
}): React.ReactElement | null {
	const offered = PROVIDERS.filter(({ id }) => providers[id]);
	if (offered.length === 0) return null;

	async function signIn(provider: SocialProvider, name: string): Promise<void> {
		const fallback = `${name} sign-in failed. Please try again.`;
		onError("");
		try {
			const { error } = await authClient.signIn.social({
				provider,
				callbackURL,
			});
			if (error) onError(error.message || fallback);
		} catch {
			onError(fallback);
		}
	}

	return (
		<>
			<div className="flex items-center gap-3">
				<Separator className="flex-1" />
				<span className="text-xs text-muted-foreground">OR</span>
				<Separator className="flex-1" />
			</div>
			<div className="flex flex-col gap-2">
				{offered.map(({ id, name }) => (
					<Button
						key={id}
						variant="outline"
						onClick={async () => signIn(id, name)}
					>
						Continue with {name}
					</Button>
				))}
			</div>
		</>
	);
}
