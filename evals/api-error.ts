export class OpenAiError extends Error {
	readonly stopSuite: boolean;
	constructor(status: number, model: string, detail: string) {
		super(
			`OpenAI HTTP ${status} for EVAL_MODEL=${JSON.stringify(model)}${detail ? `: ${detail}` : ""}`,
		);
		this.name = "OpenAiError";
		this.stopSuite = [400, 401, 403, 404, 422].includes(status);
	}
}
export async function apiError(
	response: Response,
	model: string,
	key: string,
): Promise<OpenAiError> {
	let detail = "";
	try {
		const body = (await response.json()) as { error?: { code?: unknown; message?: unknown } };
		detail = [body.error?.code, body.error?.message]
			.filter((value) => typeof value === "string")
			.join(": ");
	} catch {
		/* Do not dump an unstructured response body. */
	}
	const safeModel = model.split(key).join("[redacted]");
	const safeDetail = detail
		.split(key)
		.join("[redacted]")
		.replace(/[\r\n\t]/g, " ")
		.slice(0, 600);
	return new OpenAiError(response.status, safeModel, safeDetail);
}
