export type OfficeRole = "owner" | "admin" | "agent" | "finance" | "read_only";
export interface MembershipAccess {
  role: OfficeRole;
  status: "invited" | "active" | "suspended";
}

export function isActiveMembership(
  member: MembershipAccess | null | undefined
): member is MembershipAccess {
  return member !== null && member !== undefined && member.status === "active";
}

export function canReadOffice(member: MembershipAccess | null | undefined): boolean {
  return isActiveMembership(member);
}

export function canWriteProperty(member: MembershipAccess | null | undefined): boolean {
  return isActiveMembership(member) &&
    (member.role === "owner" || member.role === "admin" || member.role === "agent");
}

export function canInviteRole(actor: MembershipAccess | null | undefined, targetRole: OfficeRole): boolean {
  if (!isActiveMembership(actor) || targetRole === "owner") return false;
  if (actor.role === "owner") return true;
  return actor.role === "admin" && (targetRole === "agent" || targetRole === "read_only");
}

export function canChangeMemberRole(
  actor: MembershipAccess | null | undefined,
  target: MembershipAccess | null | undefined,
  nextRole: OfficeRole
): boolean {
  return isActiveMembership(actor) && actor.role === "owner" &&
    isActiveMembership(target) && target.role !== "owner" && nextRole !== "owner";
}
