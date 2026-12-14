import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { INVITE_LIFETIME_DAYS } from "@/lib/contracts/common";
import { redeemInvite } from "@/lib/hooks/use-members";

/**
 * Joins the Budget an invite link names. Signed out, it sends the visitor to
 * sign in or register with the link carried along; signed in, one click
 * spends the link.
 */
export function InviteRedeemer({
	token,
	signedInAs,
}: {
	token: string;
	signedInAs: string | null;
}) {
	const navigate = useNavigate();
	const [joining, setJoining] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function join() {
		setError(null);
		setJoining(true);
		try {
			const { budgetId } = await redeemInvite(token);
			await navigate({ to: "/budgets/$budgetId", params: { budgetId } });
		} catch (thrown) {
			setError(
				thrown instanceof Error
					? thrown.message
					: "Could not join this budget.",
			);
			setJoining(false);
		}
	}

	return (
		<div className="flex min-h-screen items-center justify-center px-4">
			<Card className="w-full max-w-sm">
				<CardHeader className="text-center">
					<CardTitle className="text-2xl font-bold">
						<h1>You&apos;re invited</h1>
					</CardTitle>
					<CardDescription>
						Join a shared budget on this OpenBudget server.
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-3">
					{error && (
						<p
							role="alert"
							className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
						>
							{error}
						</p>
					)}
					{signedInAs === null ? (
						<>
							<Button render={<Link to="/login" search={{ invite: token }} />}>
								Sign in to join
							</Button>
							<Button
								variant="outline"
								render={<Link to="/register" search={{ invite: token }} />}
							>
								Create an account
							</Button>
						</>
					) : (
						<Button onClick={join} disabled={joining}>
							{joining ? "Joining…" : `Join as ${signedInAs}`}
						</Button>
					)}
				</CardContent>
				<CardFooter className="justify-center">
					<p className="text-center text-xs text-muted-foreground">
						An invite link works once and expires after {INVITE_LIFETIME_DAYS}{" "}
						days.
					</p>
				</CardFooter>
			</Card>
		</div>
	);
}
