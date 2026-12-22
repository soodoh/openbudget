import { KeyRound } from "lucide-react";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";

/** How to set up the credential vault, for the features that need it. */
export function VaultSetupNotice({
	title,
	message,
	purpose,
	secrets,
}: {
	title: string;
	message: string;
	/** Why the key is needed, ending in a colon before the steps. */
	purpose: string;
	/** What cannot be opened again without the key, capitalized. */
	secrets: string;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2 className="flex items-center gap-2">
						<KeyRound aria-hidden="true" className="size-4" />
						{title}
					</h2>
				</CardTitle>
				<CardDescription>{message}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3 text-sm">
				<p>{purpose}</p>
				<ol className="list-decimal space-y-2 pl-5">
					<li>
						Generate a key into a file only the server can read:{" "}
						<code>openssl rand -base64 32</code>
					</li>
					<li>
						Point the server at that file:{" "}
						<code>OPENBUDGET_ENCRYPTION_KEY_FILE=&lt;path to the file&gt;</code>
					</li>
					<li>Restart OpenBudget.</li>
				</ol>
				<p className="text-muted-foreground">
					Keep the key backed up. {secrets} cannot be opened without it. To
					rotate it, add the old key as a line of the file{" "}
					<code>OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE</code> names and put
					the new one in the key file.
				</p>
			</CardContent>
		</Card>
	);
}
