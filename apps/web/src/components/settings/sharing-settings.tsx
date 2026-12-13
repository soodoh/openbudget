import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { MemberAvatar } from "@/components/member-avatar";
import { InviteLinks } from "@/components/settings/invite-links";
import {
	LeaveBudgetButton,
	TransferOwnershipDialog,
} from "@/components/settings/membership-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	BudgetMemberRequestError,
	useAddMember,
	useMembers,
	useRemoveMember,
	useUpdateMemberRole,
} from "@/lib/hooks/use-members";

const roles: Record<BudgetRole, string> = {
	owner: "Owner",
	editor: "Editor",
	viewer: "Viewer",
};

export function SharingSettings({
	budgetId,
	budgetName,
	role,
	signedInEmail,
}: {
	budgetId: string;
	budgetName: string;
	role: BudgetRole;
	signedInEmail: string;
}) {
	const navigate = useNavigate();
	const canManage = role === "owner";
	const members = useMembers(budgetId);
	const addMember = useAddMember(budgetId);
	const updateRole = useUpdateMemberRole(budgetId);
	const removeMember = useRemoveMember(budgetId, () =>
		navigate({ to: "/", replace: true }),
	);
	const [email, setEmail] = useState("");
	const [newRole, setNewRole] = useState<BudgetRole>("viewer");
	const busy =
		addMember.isPending || updateRole.isPending || removeMember.isPending;
	const error = addMember.error ?? updateRole.error ?? removeMember.error;

	function clearErrors() {
		addMember.reset();
		updateRole.reset();
		removeMember.reset();
	}

	function add(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!email.trim()) return;
		clearErrors();
		addMember.mutate(
			{ email: email.trim(), role: newRole },
			{
				onSuccess: () => {
					setEmail("");
					setNewRole("viewer");
				},
			},
		);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>Household &amp; Sharing</h2>
				</CardTitle>
				<CardDescription>
					{canManage
						? "Give someone access using the email address of their registered OpenBudget account."
						: "Only owners can manage sharing."}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{canManage && (
					<form onSubmit={add} className="flex flex-wrap items-end gap-3">
						<div className="min-w-0 flex-1 space-y-1.5 sm:max-w-xs">
							<Label htmlFor="sharing-email">Email address</Label>
							<Input
								id="sharing-email"
								type="email"
								value={email}
								onChange={(event) => setEmail(event.target.value)}
								placeholder="someone@example.com"
								disabled={busy}
								required
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="sharing-role">Role</Label>
							<MemberRoleSelect
								id="sharing-role"
								role={newRole}
								onChange={setNewRole}
								disabled={busy}
							/>
						</div>
						<Button type="submit" disabled={!email.trim() || busy}>
							Add Member
						</Button>
					</form>
				)}
				{canManage && <InviteLinks budgetId={budgetId} />}
				{error && (
					<p role="alert" className="text-destructive">
						{error === addMember.error &&
						error instanceof BudgetMemberRequestError &&
						error.status === 404
							? "No registered user found with that email address."
							: error.message}
					</p>
				)}
				{members.isPending ? (
					<p role="status" className="text-muted-foreground">
						Loading members…
					</p>
				) : members.isError ? (
					<p role="alert" className="text-destructive">
						{members.error.message}
					</p>
				) : (
					<ul
						aria-label="Budget members"
						className="divide-y rounded-lg border"
					>
						{members.data.map((member) => (
							<li
								key={member.id}
								className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3"
							>
								<MemberAvatar
									member={{
										userId: member.userId,
										name: member.name,
										avatarMode: member.avatarMode,
										avatarEmoji: member.avatarEmoji,
										hasAvatarImage: member.hasAvatarImage,
									}}
								/>
								<div className="min-w-0 flex-1 basis-40">
									<p className="break-words font-medium">{member.name}</p>
									<p className="break-words text-xs text-muted-foreground">
										{member.email}
									</p>
								</div>
								<Badge variant="secondary">{roles[member.role]}</Badge>
								{canManage && (
									<div className="flex items-center gap-2">
										<MemberRoleSelect
											label={`Role for ${member.name} (${member.email})`}
											role={member.role}
											disabled={busy}
											onChange={(value) => {
												clearErrors();
												updateRole.mutate({ memberId: member.id, role: value });
											}}
										/>
										<Button
											variant="destructive"
											size="sm"
											aria-label={`Remove ${member.name} (${member.email})`}
											disabled={busy}
											onClick={() => {
												clearErrors();
												removeMember.mutate({
													memberId: member.id,
													isSelf: member.email === signedInEmail,
												});
											}}
										>
											Remove
										</Button>
									</div>
								)}
							</li>
						))}
					</ul>
				)}
				{members.data && (
					<div className="flex flex-wrap items-start gap-3">
						{canManage && (
							<TransferOwnershipDialog
								budgetId={budgetId}
								members={members.data}
								signedInEmail={signedInEmail}
							/>
						)}
						<LeaveBudgetButton
							budgetId={budgetId}
							budgetName={budgetName}
							isSoleOwner={
								role === "owner" &&
								members.data.filter((member) => member.role === "owner")
									.length <= 1
							}
						/>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function MemberRoleSelect({
	id,
	label,
	role,
	disabled,
	onChange,
}: {
	id?: string;
	label?: string;
	role: BudgetRole;
	disabled: boolean;
	onChange: (value: BudgetRole) => void;
}) {
	return (
		<Select
			items={roles}
			value={role}
			disabled={disabled}
			onValueChange={(value) => {
				if (value && value !== role) onChange(value);
			}}
		>
			<SelectTrigger id={id} aria-label={label}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{Object.entries(roles).map(([value, name]) => (
					<SelectItem key={value} value={value}>
						{name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
