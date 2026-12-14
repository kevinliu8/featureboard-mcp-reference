import type { OrgId } from "./seed";

export interface DemoUser {
	userId: string;
	email: string;
	name: string;
	orgId: OrgId;
	passwordEnv: "ALICE_PASSWORD" | "GUS_PASSWORD";
}

export const demoUsers: readonly DemoUser[] = [
	{
		userId: "u_alice",
		email: "alice@acme.test",
		name: "Alice",
		orgId: "acme",
		passwordEnv: "ALICE_PASSWORD",
	},
	{
		userId: "u_gus",
		email: "gus@globex.test",
		name: "Gus",
		orgId: "globex",
		passwordEnv: "GUS_PASSWORD",
	},
];

export function findDemoUser(email: string): DemoUser | undefined {
	return demoUsers.find((user) => user.email === email);
}
