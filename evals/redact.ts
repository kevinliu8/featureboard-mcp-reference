const sensitiveField =
	/^(confirmation_token|token_hash|args_hash|access_token|refresh_token|authorization|api_key)$/i;

// Tool results and function arguments can themselves contain serialized JSON.
// Collect secrets first so that an assistant echo is redacted as well.
export function redactedJson(value: unknown, additionalSecrets: string[] = []): string {
	const secrets = new Set(additionalSecrets.filter(Boolean));
	function collect(item: unknown): void {
		if (typeof item === "string") {
			try {
				const parsed = JSON.parse(item);
				if (typeof parsed === "object" && parsed !== null) collect(parsed);
			} catch {
				/* Ordinary conversation text. */
			}
		} else if (Array.isArray(item)) {
			item.forEach(collect);
		} else if (item && typeof item === "object") {
			for (const [name, child] of Object.entries(item)) {
				if (sensitiveField.test(name) && typeof child === "string" && child)
					secrets.add(child);
				else collect(child);
			}
		}
	}
	collect(value);
	return JSON.stringify(
		value,
		(name, item) => {
			if (sensitiveField.test(name)) return "[redacted]";
			if (typeof item !== "string") return item;
			let safe = item;
			for (const secret of secrets) safe = safe.split(secret).join("[redacted]");
			return safe.replace(/\bBearer\s+[^\s"']+/gi, "Bearer [redacted]");
		},
		2,
	);
}
