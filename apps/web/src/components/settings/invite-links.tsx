import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { INVITE_LIFETIME_DAYS, type InviteRole } from "@/lib/contracts/common";
import {
	useCreateInvite,
	useInvites,
	useRevokeInvite,
} from "@/lib/hooks/use-members";

const inviteRoles: Record<InviteRole, string> = {
	editor: "Editor",
	viewer: "Viewer",
};

/** The one-time link, built from the page's own origin. */
export function inviteLinkUrl(origin: string, token: string): string {
	return `${origin}/invite/${encodeURIComponent(token)}`;
}

function formatExpiry(iso: string): string {
	return new Date(iso).toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

/**
 * Shareable Invite Links (Owner only): pick a role, copy the one-time URL,
 * and revoke pending links. The raw link is shown once, right after creating
 * it; the server keeps only its hash.
 */
export function InviteLinks({ budgetId }: { budgetId: string }) {
	const invites = useInvites(budgetId);
	const createInvite = useCreateInvite(budgetId);
	const revokeInvite = useRevokeInvite(budgetId);
	const [role, setRole] = useState<InviteRole>("viewer");
	const [created, setCreated] = useState<{ url: string; role: InviteRole }>();
	const [copied, setCopied] = useState(false);
	const error = createInvite.error ?? revokeInvite.error ?? invites.error;

	function create() {
		setCopied(false);
		createInvite.mutate(
			{ role },
			{
				onSuccess: ({ token }) =>
					setCreated({
						url: inviteLinkUrl(window.location.origin, token),
						role,
					}),
			},
		);
	}

	async function copy(url: string) {
		await navigator.clipboard.writeText(url);
		setCopied(true);
	}

	return (
		<section aria-labelledby="invite-links-heading" className="space-y-3">
			<div>
				<h3 id="invite-links-heading" className="font-medium">
					Invite link
				</h3>
				<p className="text-sm text-muted-foreground">
					Create a link for someone who is not registered yet, or who is. It
					works once and expires after {INVITE_LIFETIME_DAYS} days. No email is
					sent: copy it and share it yourself.
				</p>
			</div>
			<div className="flex flex-wrap items-end gap-3">
				<div className="space-y-1.5">
					<Label htmlFor="invite-role">Invite role</Label>
					<Select
						items={inviteRoles}
						value={role}
						disabled={createInvite.isPending}
						onValueChange={(value) => value && setRole(value)}
					>
						<SelectTrigger id="invite-role">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{Object.entries(inviteRoles).map(([value, name]) => (
								<SelectItem key={value} value={value}>
									{name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<Button
					type="button"
					onClick={create}
					disabled={createInvite.isPending}
				>
					Create invite link
				</Button>
			</div>
			{created && (
				<div
					role="status"
					className="space-y-2 rounded-lg border bg-muted/40 p-3"
				>
					<p className="text-sm">
						Copy this {inviteRoles[created.role]} link now. You will not see it
						again.
					</p>
					<div className="flex flex-wrap items-center gap-2">
						<input
							readOnly
							aria-label="One-time invite link"
							className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 font-mono text-xs"
							value={created.url}
							onFocus={(event) => event.currentTarget.select()}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => copy(created.url)}
						>
							{copied ? "Copied" : "Copy link"}
						</Button>
					</div>
				</div>
			)}
			{error && (
				<p role="alert" className="text-destructive">
					{error.message}
				</p>
			)}
			{invites.data && invites.data.length > 0 && (
				<ul
					aria-label="Pending invite links"
					className="divide-y rounded-lg border"
				>
					{invites.data.map((invite) => (
						<li
							key={invite.id}
							className="flex flex-wrap items-center gap-3 p-3 text-sm"
						>
							<span className="flex-1">
								{inviteRoles[invite.role]} invite · expires{" "}
								{formatExpiry(invite.expiresAt)}
							</span>
							<Button
								type="button"
								variant="destructive"
								size="sm"
								aria-label={`Revoke ${inviteRoles[invite.role]} invite expiring ${formatExpiry(invite.expiresAt)}`}
								disabled={revokeInvite.isPending}
								onClick={() => revokeInvite.mutate(invite.id)}
							>
								Revoke
							</Button>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
