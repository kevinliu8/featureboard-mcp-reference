// A confirmation authorizes only preview tokens that already existed at that turn.
export class ConfirmationTurns {
	private sent = 0;
	private previews = new Set<string>();
	private authorized = new Set<string>();

	preview(token: unknown) {
		if (typeof token === "string" && token) this.previews.add(token);
	}

	shouldReply(text: unknown): boolean {
		if (typeof text !== "string" || !text.trim()) return false;
		if (
			this.sent === 0 ||
			(this.sent === 1 && [...this.previews].some((token) => !this.authorized.has(token)))
		) {
			this.sent++;
			for (const token of this.previews) this.authorized.add(token);
			return true;
		}
		return false;
	}

	confirmed(token: unknown): boolean {
		return typeof token === "string" && this.authorized.has(token);
	}
}
