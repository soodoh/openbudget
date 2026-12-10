import { Check, Copy, KeyRound, Plus } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	PERSONAL_ACCESS_TOKEN_CAPABILITIES,
	PERSONAL_ACCESS_TOKEN_CAPABILITY_LABELS,
	PERSONAL_ACCESS_TOKEN_EXPIRIES,
	PERSONAL_ACCESS_TOKEN_EXPIRY_LABELS,
	PERSONAL_ACCESS_TOKEN_SCOPE_MODE_LABELS,
	PERSONAL_ACCESS_TOKEN_SCOPE_MODES,
	type PersonalAccessTokenCapability,
	type PersonalAccessTokenExpiry,
	type PersonalAccessTokenScopeMode,
} from "@/lib/contracts/common";
import {
	PERSONAL_ACCESS_TOKEN_NAME_MAX_LENGTH,
	type PersonalAccessTokenSummary,
} from "@/lib/contracts/personal-access-tokens";
import { useBudgets } from "@/lib/hooks/use-budgets";
import {
	useCreatePersonalAccessToken,
	usePersonalAccessTokens,
	useRevokePersonalAccessToken,
} from "@/lib/hooks/use-personal-access-tokens";

const dayFormatter = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});

function formatDay(iso: string | null): string {
	return iso === null ? "Never" : dayFormatter.format(new Date(iso));
}

function scopeLabel(token: PersonalAccessTokenSummary): string {
	return token.scopeMode === "all_budgets"
		? PERSONAL_ACCESS_TOKEN_SCOPE_MODE_LABELS.all_budgets
		: token.budgets.map(({ name }) => name).join(", ") || "No budgets";
}

/** Account Settings → Personal Access Tokens: create, list, and revoke. */
export function PersonalAccessTokensSettings() {
	const tokensQuery = usePersonalAccessTokens();
	const revoke = useRevokePersonalAccessToken();
	const [createOpen, setCreateOpen] = useState(false);
	const tokens = tokensQuery.data ?? [];

	return (
		<Card>
			<CardHeader className="flex flex-wrap items-start justify-between gap-3">
				<div className="space-y-1.5">
					<CardTitle>Personal Access Tokens</CardTitle>
					<CardDescription>
						Tokens let scripts and companion apps call the OpenBudget API (
						<code>/api/v1</code>) as you. They can never manage tokens, members,
						or Bank Connections.
					</CardDescription>
					<p className="text-sm">
						<a className="underline underline-offset-4" href="/api/v1/docs">
							API docs
						</a>
						{" · "}
						<a
							className="underline underline-offset-4"
							href="/api/v1/openapi.json"
						>
							OpenAPI 3.1 document
						</a>
					</p>
				</div>
				<Button onClick={() => setCreateOpen(true)}>
					<Plus /> Create token
				</Button>
			</CardHeader>
			<CardContent className="space-y-3">
				{revoke.error && (
					<p role="alert" className="text-sm text-destructive">
						{revoke.error.message}
					</p>
				)}
				{tokensQuery.isPending ? (
					<p role="status">Loading tokens…</p>
				) : tokensQuery.isError ? (
					<p role="alert" className="text-destructive">
						Unable to load Personal Access Tokens.
					</p>
				) : tokens.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						No active Personal Access Tokens.
					</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-left text-muted-foreground">
								<tr>
									<th className="py-2 pr-3 font-medium">Name</th>
									<th className="py-2 pr-3 font-medium">Token</th>
									<th className="py-2 pr-3 font-medium">Capability</th>
									<th className="py-2 pr-3 font-medium">Scope</th>
									<th className="py-2 pr-3 font-medium">Last used</th>
									<th className="py-2 pr-3 font-medium">Expires</th>
									<th className="py-2 font-medium">
										<span className="sr-only">Actions</span>
									</th>
								</tr>
							</thead>
							<tbody>
								{tokens.map((token) => (
									<tr key={token.id} className="border-t">
										<td className="py-2 pr-3 font-medium break-words">
											{token.name}
										</td>
										<td className="py-2 pr-3 font-mono text-xs">
											{token.tokenPrefix}…
										</td>
										<td className="py-2 pr-3">
											{
												PERSONAL_ACCESS_TOKEN_CAPABILITY_LABELS[
													token.capability
												]
											}
										</td>
										<td className="py-2 pr-3">{scopeLabel(token)}</td>
										<td className="py-2 pr-3">{formatDay(token.lastUsedAt)}</td>
										<td className="py-2 pr-3">{formatDay(token.expiresAt)}</td>
										<td className="py-2 text-right">
											<Button
												variant="destructive"
												size="sm"
												aria-label={`Revoke ${token.name}`}
												disabled={revoke.isPending}
												onClick={() => revoke.mutate(token.id)}
											>
												Revoke
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</CardContent>
			<CreateTokenDialog open={createOpen} onOpenChange={setCreateOpen} />
		</Card>
	);
}

function CreateTokenDialog({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-lg">
				{/* Unmounting on close drops the form and the one-time secret. */}
				{open && <CreateTokenFlow onDone={() => onOpenChange(false)} />}
			</DialogContent>
		</Dialog>
	);
}

function CreateTokenFlow({ onDone }: { onDone: () => void }) {
	const create = useCreatePersonalAccessToken();
	const [secret, setSecret] = useState<string | null>(null);

	if (secret !== null) return <TokenSecret secret={secret} onDone={onDone} />;

	return (
		<>
			<DialogHeader>
				<DialogTitle>Create Personal Access Token</DialogTitle>
				<DialogDescription>
					Choose what the token can do and which Budgets it reaches. It never
					exceeds your own Budget Role.
				</DialogDescription>
			</DialogHeader>
			<CreateTokenForm
				pending={create.isPending}
				error={create.error?.message ?? null}
				onSubmit={(input) =>
					create.mutate(input, {
						onSuccess: (created) => setSecret(created.secret),
					})
				}
			/>
		</>
	);
}

function CreateTokenForm({
	pending,
	error,
	onSubmit,
}: {
	pending: boolean;
	error: string | null;
	onSubmit: (input: {
		name: string;
		capability: PersonalAccessTokenCapability;
		scopeMode: PersonalAccessTokenScopeMode;
		budgetIds: string[];
		expiry: PersonalAccessTokenExpiry;
	}) => void;
}) {
	const id = useId();
	const { data: budgets = [] } = useBudgets();
	const [name, setName] = useState("");
	const [capability, setCapability] =
		useState<PersonalAccessTokenCapability>("read");
	const [scopeMode, setScopeMode] =
		useState<PersonalAccessTokenScopeMode>("all_budgets");
	const [budgetIds, setBudgetIds] = useState<string[]>([]);
	const [expiry, setExpiry] = useState<PersonalAccessTokenExpiry>("90d");

	const selectedBudgetIds = scopeMode === "selected_budgets" ? budgetIds : [];
	const valid =
		name.trim().length > 0 &&
		(scopeMode === "all_budgets" || selectedBudgetIds.length > 0);

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!valid) return;
		onSubmit({
			name: name.trim(),
			capability,
			scopeMode,
			budgetIds: selectedBudgetIds,
			expiry,
		});
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="space-y-1.5">
				<Label htmlFor={`${id}-name`}>Name</Label>
				<Input
					id={`${id}-name`}
					value={name}
					maxLength={PERSONAL_ACCESS_TOKEN_NAME_MAX_LENGTH}
					placeholder="For example, Receipt importer"
					onChange={(event) => setName(event.target.value)}
					autoComplete="off"
					required
				/>
			</div>
			<RadioGroup
				legend="Capability"
				name={`${id}-capability`}
				options={PERSONAL_ACCESS_TOKEN_CAPABILITIES.map((value) => ({
					value,
					label: PERSONAL_ACCESS_TOKEN_CAPABILITY_LABELS[value],
				}))}
				value={capability}
				onChange={setCapability}
			/>
			<RadioGroup
				legend="Scope"
				name={`${id}-scope`}
				options={PERSONAL_ACCESS_TOKEN_SCOPE_MODES.map((value) => ({
					value,
					label: PERSONAL_ACCESS_TOKEN_SCOPE_MODE_LABELS[value],
				}))}
				value={scopeMode}
				onChange={setScopeMode}
			/>
			{scopeMode === "selected_budgets" && (
				<fieldset className="space-y-1.5">
					<legend className="text-sm font-medium">Budgets</legend>
					{budgets.length === 0 ? (
						<p className="text-sm text-muted-foreground">No budgets yet.</p>
					) : (
						budgets.map((budget) => (
							<label
								key={budget.id}
								className="flex items-center gap-2 text-sm"
							>
								<input
									type="checkbox"
									checked={budgetIds.includes(budget.id)}
									onChange={(event) =>
										setBudgetIds((current) =>
											event.target.checked
												? [...current, budget.id]
												: current.filter((value) => value !== budget.id),
										)
									}
								/>
								{budget.name}
							</label>
						))
					)}
				</fieldset>
			)}
			<RadioGroup
				legend="Expires"
				name={`${id}-expiry`}
				options={PERSONAL_ACCESS_TOKEN_EXPIRIES.map((value) => ({
					value,
					label: PERSONAL_ACCESS_TOKEN_EXPIRY_LABELS[value],
				}))}
				value={expiry}
				onChange={setExpiry}
			/>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button type="submit" disabled={!valid || pending}>
					{pending ? "Creating…" : "Create token"}
				</Button>
			</DialogFooter>
		</form>
	);
}

function RadioGroup<T extends string>({
	legend,
	name,
	options,
	value,
	onChange,
}: {
	legend: string;
	name: string;
	options: { value: T; label: string }[];
	value: T;
	onChange: (value: T) => void;
}) {
	return (
		<fieldset className="space-y-1.5">
			<legend className="text-sm font-medium">{legend}</legend>
			<div className="flex flex-wrap gap-x-4 gap-y-1.5">
				{options.map((option) => (
					<label key={option.value} className="flex items-center gap-2 text-sm">
						<input
							type="radio"
							name={name}
							value={option.value}
							checked={value === option.value}
							onChange={() => onChange(option.value)}
						/>
						{option.label}
					</label>
				))}
			</div>
		</fieldset>
	);
}

function TokenSecret({
	secret,
	onDone,
}: {
	secret: string;
	onDone: () => void;
}) {
	const id = useId();
	const [copied, setCopied] = useState(false);

	async function copy() {
		await navigator.clipboard.writeText(secret);
		setCopied(true);
	}

	return (
		<>
			<DialogHeader>
				<DialogTitle className="flex items-center gap-2">
					<KeyRound className="size-4" /> Copy your new token
				</DialogTitle>
				<DialogDescription>
					Store it somewhere safe now. You won't be able to see it again.
				</DialogDescription>
			</DialogHeader>
			<div className="space-y-1.5">
				<Label htmlFor={`${id}-secret`}>Token</Label>
				<div className="flex gap-2">
					<Input
						id={`${id}-secret`}
						readOnly
						value={secret}
						className="font-mono text-xs"
						onFocus={(event) => event.target.select()}
					/>
					<Button
						type="button"
						variant="outline"
						aria-label={copied ? "Copied" : "Copy token"}
						onClick={() => void copy()}
					>
						{copied ? <Check /> : <Copy />}
						{copied ? "Copied" : "Copy"}
					</Button>
				</div>
			</div>
			<DialogFooter>
				<Button onClick={onDone}>Done</Button>
			</DialogFooter>
		</>
	);
}
