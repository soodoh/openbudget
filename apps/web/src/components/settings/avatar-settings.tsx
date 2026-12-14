import { useState } from "react";
import { MemberAvatar } from "@/components/member-avatar";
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
	useMyAvatar,
	useSetAvatarAppearance,
	useUploadAvatarImage,
} from "@/lib/hooks/use-avatar";

const SUGGESTED_EMOJI = ["🦊", "🐼", "🦉", "🐙", "🌻", "🚀", "🎸", "☕"];

/** Pick how you look to the people you share a Budget with. */
export function AvatarSettings() {
	const avatar = useMyAvatar();
	const save = useSetAvatarAppearance();
	const upload = useUploadAvatarImage();
	const [emoji, setEmoji] = useState("");
	const error = save.error ?? upload.error;
	const busy = save.isPending || upload.isPending;
	const mine = avatar.data;

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>Member Avatar</h2>
				</CardTitle>
				<CardDescription>
					Shown beside your name in shared budgets, on accounts and transactions
					attributed to you, and in the Review Queue.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{avatar.isPending ? (
					<p role="status">Loading avatar…</p>
				) : avatar.isError || !mine ? (
					<p role="alert" className="text-destructive">
						Unable to load your avatar.
					</p>
				) : (
					<>
						<div className="flex items-center gap-3">
							<MemberAvatar member={mine} size="lg" />
							<p className="text-sm text-muted-foreground">
								{mine.avatarMode === "uploaded_image"
									? "Using your uploaded image."
									: mine.avatarMode === "emoji"
										? "Using an emoji."
										: "Using your initials on a color chosen for you."}
							</p>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="button"
								variant={
									mine.avatarMode === "initials_color" ? "default" : "outline"
								}
								aria-pressed={mine.avatarMode === "initials_color"}
								disabled={busy}
								onClick={() => save.mutate({ mode: "initials_color" })}
							>
								Use initials
							</Button>
						</div>
						<form
							className="flex flex-wrap items-end gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (emoji.trim()) save.mutate({ mode: "emoji", emoji });
							}}
						>
							<div className="space-y-1.5">
								<Label htmlFor="avatar-emoji">Emoji</Label>
								<Input
									id="avatar-emoji"
									className="w-24"
									value={emoji}
									maxLength={16}
									placeholder="🦊"
									onChange={(event) => setEmoji(event.target.value)}
								/>
							</div>
							<Button type="submit" disabled={busy || !emoji.trim()}>
								Use emoji
							</Button>
							<div className="flex flex-wrap gap-1">
								{SUGGESTED_EMOJI.map((option) => (
									<Button
										key={option}
										type="button"
										size="icon-sm"
										variant="ghost"
										aria-label={`Pick ${option}`}
										onClick={() => setEmoji(option)}
									>
										{option}
									</Button>
								))}
							</div>
						</form>
						<div className="space-y-1.5">
							<Label htmlFor="avatar-image">Upload an image</Label>
							<Input
								id="avatar-image"
								type="file"
								accept="image/png,image/jpeg,image/webp"
								disabled={busy}
								onChange={(event) => {
									const file = event.target.files?.[0];
									if (file) upload.mutate(file);
									event.target.value = "";
								}}
							/>
							<p className="text-xs text-muted-foreground">
								PNG, JPEG or WebP, up to 512 KiB.
							</p>
						</div>
					</>
				)}
				{error && (
					<p role="alert" className="text-destructive">
						{error.message}
					</p>
				)}
			</CardContent>
		</Card>
	);
}
