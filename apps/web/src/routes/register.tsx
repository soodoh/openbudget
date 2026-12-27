import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { SocialLogin } from "@/components/auth/social-login";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { getEnabledSocialProviders } from "@/lib/social-providers-fn";

export const Route = createFileRoute("/register")({
	validateSearch: (search: Record<string, unknown>): { invite?: string } =>
		// A Shareable Invite Link token to spend once signed in.
		typeof search.invite === "string" ? { invite: search.invite } : {},
	loader: async () => getEnabledSocialProviders(),
	component: RegisterPage,
});

function RegisterPage(): React.ReactElement {
	const navigate = useNavigate();
	const { invite } = Route.useSearch();
	const socialProviders = Route.useLoaderData();
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);

	async function handleSubmit(
		e: React.SyntheticEvent<HTMLFormElement>,
	): Promise<void> {
		e.preventDefault();
		setError("");
		setLoading(true);

		const fallback = "Registration failed. Please try again.";
		// The client rejects, rather than returning an error, when `fetch` fails.
		const { error: signUpError } = await authClient.signUp
			.email({
				email,
				password,
				name,
			})
			.catch(() => ({ error: { message: fallback } }));

		if (signUpError) {
			setError(signUpError.message ?? fallback);
			setLoading(false);
			return;
		}

		// With an invite link, the invite page joins the Budget now that they are in.
		await (invite
			? navigate({ to: "/invite/$token", params: { token: invite } })
			: navigate({ to: "/" }));
	}

	return (
		<div className="flex min-h-screen items-center justify-center px-4">
			<Card className="w-full max-w-sm">
				<CardHeader className="text-center">
					<CardTitle className="text-2xl font-bold">OpenBudget</CardTitle>
					<CardDescription>Create your account</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-4">
					{error && (
						<div className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
							{error}
						</div>
					)}
					<form onSubmit={handleSubmit} className="flex flex-col gap-4">
						<div className="flex flex-col gap-2">
							<Label htmlFor="name">Name</Label>
							<Input
								id="name"
								type="text"
								placeholder="Your name"
								value={name}
								onChange={(e) => setName(e.target.value)}
								required
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor="email">Email</Label>
							<Input
								id="email"
								type="email"
								placeholder="you@example.com"
								value={email}
								onChange={(e) => setEmail(e.target.value)}
								required
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor="password">Password</Label>
							<Input
								id="password"
								type="password"
								placeholder="Choose a password"
								value={password}
								onChange={(e) => setPassword(e.target.value)}
								required
							/>
						</div>
						<Button type="submit" disabled={loading}>
							{loading ? "Creating account..." : "Create account"}
						</Button>
					</form>
					<SocialLogin
						providers={socialProviders}
						callbackURL={invite ? `/invite/${encodeURIComponent(invite)}` : "/"}
						onError={setError}
					/>
				</CardContent>
				<CardFooter className="justify-center">
					<p className="text-sm text-muted-foreground">
						Already have an account?{" "}
						<Link
							to="/login"
							search={{ invite }}
							className="text-primary underline"
						>
							Sign in
						</Link>
					</p>
				</CardFooter>
			</Card>
		</div>
	);
}
