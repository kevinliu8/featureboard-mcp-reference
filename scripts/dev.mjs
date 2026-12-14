import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = path.join(root, "node_modules/wrangler/bin/wrangler.js");

const children = [
	spawn(process.execPath, [wrangler, "dev", "-c", "auth/wrangler.jsonc"], {
		cwd: root,
		stdio: "inherit",
	}),
	spawn(process.execPath, [wrangler, "dev", "-c", "wrangler.jsonc"], {
		cwd: root,
		stdio: "inherit",
	}),
];

function stop() {
	for (const child of children) child.kill("SIGTERM");
}

process.on("SIGINT", () => {
	stop();
	process.exit(0);
});
process.on("SIGTERM", () => {
	stop();
	process.exit(0);
});

await Promise.all(
	children.map(
		(child) =>
			new Promise((resolve) => {
				child.on("exit", resolve);
			}),
	),
);
