const COOKIE = "featureboard_user";
const MAX_AGE_SECONDS = 60 * 60;
const FUTURE_SKEW_SECONDS = 60;

function bytesToBase64Url(bytes: ArrayBuffer): string {
	let binary = "";
	for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function mac(payload: string, secret: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signed = await crypto.subtle.sign(
		"HMAC",
		key,
		new TextEncoder().encode(payload),
	);
	return bytesToBase64Url(signed);
}

function signaturesMatch(left: string, right: string): boolean {
	if (left.length !== right.length) return false;
	let diff = 0;
	for (let index = 0; index < left.length; index += 1) {
		diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
	}
	return diff === 0;
}

export async function sessionCookie(
	email: string,
	secret: string,
	issuedAtSeconds: number,
): Promise<string> {
	const value = await signSession(email, secret, issuedAtSeconds);
	return `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${MAX_AGE_SECONDS}`;
}

async function signSession(
	email: string,
	secret: string,
	issuedAtSeconds: number,
): Promise<string> {
	const issuedAt = String(issuedAtSeconds);
	const signature = await mac(`${email}\n${issuedAt}`, secret);
	return `${encodeURIComponent(email)}.${issuedAt}.${signature}`;
}

export async function emailFromSessionCookie(
	cookieHeader: string,
	secret: string,
	nowSeconds: number,
): Promise<string | undefined> {
	const pair = cookieHeader
		.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith(`${COOKIE}=`));
	if (!pair || !secret) return undefined;
	const raw = pair.slice(`${COOKIE}=`.length);
	const macAt = raw.lastIndexOf(".");
	const timeAt = raw.lastIndexOf(".", macAt - 1);
	if (timeAt <= 0 || macAt <= timeAt) return undefined;
	const email = decodeURIComponent(raw.slice(0, timeAt));
	const issuedAt = Number(raw.slice(timeAt + 1, macAt));
	const signature = raw.slice(macAt + 1);
	if (!Number.isSafeInteger(issuedAt)) return undefined;
	const age = nowSeconds - issuedAt;
	if (age > MAX_AGE_SECONDS || age < -FUTURE_SKEW_SECONDS) return undefined;
	const expected = await mac(`${email}\n${issuedAt}`, secret);
	if (!signaturesMatch(expected, signature)) return undefined;
	return email;
}
