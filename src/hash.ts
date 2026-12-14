export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value),
	);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

export async function creditArgsHash(
	amountCents: number,
	reason: string,
): Promise<string> {
	return sha256Hex(JSON.stringify({ amount_cents: amountCents, reason }));
}
