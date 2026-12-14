import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sql = execFileSync(
	process.execPath,
	[
		"--experimental-strip-types",
		"--input-type=module",
		"-e",
		`import { seedSql } from "./src/seed-sql.ts"; process.stdout.write(seedSql());`,
	],
	{ cwd: root, encoding: "utf8" },
);
const file = path.join(mkdtempSync(path.join(tmpdir(), "featureboard-seed-")), "seed.sql");
writeFileSync(file, sql);
execFileSync(
	process.execPath,
	[
		path.join(root, "node_modules/wrangler/bin/wrangler.js"),
		"d1",
		"execute",
		"featureboard",
		"--local",
		"--file",
		file,
	],
	{ cwd: root, stdio: "inherit" },
);
