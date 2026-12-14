import { AsyncLocalStorage } from "node:async_hooks";

const requestStore = new AsyncLocalStorage<Request>();
let clockOverride = false;

export function allowClockOverride(enabled: boolean): void {
	clockOverride = enabled;
}

export function withRequest<T>(request: Request, fn: () => T): T {
	return requestStore.run(request, fn);
}

export function nowMs(): number {
	if (clockOverride) {
		const raw = requestStore.getStore()?.headers.get("x-featureboard-now");
		if (raw) {
			const parsed = Date.parse(raw);
			if (!Number.isNaN(parsed)) return parsed;
		}
	}
	return Date.now();
}

export function nowIso(): string {
	return new Date(nowMs()).toISOString();
}
