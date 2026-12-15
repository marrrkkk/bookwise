'use server';

import { revalidatePath } from 'next/cache';
import {
  changeMemberRoleHandler,
  deactivateMemberHandler,
  inviteMemberHandler,
  reactivateMemberHandler,
  setStaffServicesHandler,
  updateMemberHandler,
} from './handlers';
import type { ActionResult } from './result';

// Thin wrappers over the handler cores in lib/actions/handlers.ts
// (gate order lives there). revalidatePath runs after a core
// returns ok, outside runAction's conversion boundary.

export async function inviteMemberAction(
  raw: unknown,
): Promise<ActionResult<{ token: string; invitationId: string }>> {
  const result = await inviteMemberHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/team');
  }
  return result;
}

export async function changeMemberRoleAction(
  raw: unknown,
): Promise<
  ActionResult<{
    memberId: string;
    previousRole: string;
    role: string;
    added: string[];
    removed: string[];
  }>
> {
  const result = await changeMemberRoleHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/team');
  }
  return result;
}

export async function deactivateMemberAction(
  raw: unknown,
): Promise<
  ActionResult<{
    memberId: string;
    alreadyDeactivated: boolean;
    sessionEnd: boolean;
  }>
> {
  const result = await deactivateMemberHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/team');
  }
  return result;
}

export async function reactivateMemberAction(
  raw: unknown,
): Promise<
  ActionResult<{ memberId: string; alreadyActive: boolean }>
> {
  const result = await reactivateMemberHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/team');
  }
  return result;
}

export async function setStaffServicesAction(
  raw: unknown,
): Promise<
  ActionResult<{ memberId: string; serviceIds: string[] }>
> {
  const result = await setStaffServicesHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/team');
  }
  return result;
}

export async function updateMemberAction(
  raw: unknown,
): Promise<ActionResult<{ memberId: string }>> {
  const result = await updateMemberHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/team');
  }
  return result;
}
