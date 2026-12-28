import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../infrastructure/errors';
import {
  assertGroupAccess,
  assertGroupOwner,
  fetchGroupRow,
  type GroupRow,
} from '../modules/groups/group.service';

export type GroupAccessLevel = 'owner' | 'member';

async function authorizeGroupAccess(
  req: Request,
  groupId: string,
  level: GroupAccessLevel,
): Promise<GroupRow> {
  const userId = req.user?.id;
  if (!userId) {
    throw new UnauthorizedError();
  }

  const groupRow = await fetchGroupRow(groupId);
  if (level === 'owner') {
    await assertGroupOwner(groupRow, userId);
  } else {
    await assertGroupAccess(groupRow, userId);
  }

  return groupRow;
}

/** Assert group access using `:id` route param. Attaches loaded row to `req.group`. */
export function requireGroupAccess(level: GroupAccessLevel) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const groupId = req.params.id;
    if (!groupId) {
      next(new Error('requireGroupAccess: missing :id route param'));
      return;
    }

    void authorizeGroupAccess(req, groupId, level)
      .then((groupRow) => {
        req.group = groupRow;
        next();
      })
      .catch(next);
  };
}
