import type { OrgId } from "./seed";

export interface AuthProps {
	userId: string;
	email: string;
	name: string;
	orgId: OrgId;
}
