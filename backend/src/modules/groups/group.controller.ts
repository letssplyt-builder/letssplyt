import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { GROUP_EVENT_CATEGORIES } from '@letssplyt/shared/group.types';
import {
  createGroup,
  deleteGroup,
  getGroupById,
  getGroupMemberDetail,
  listGroups,
} from './group.service';
import {
  disputeGroupMemberPayment,
  markGroupMemberPaid,
} from './group-settlement.service';
import { addManualGroupMember, removeGroupMember } from './group-member.service';
import { createGroupEvent, syncGroupEventMembers } from './group-event.service';
import { appJoinGroup, getGroupJoinPreview } from './group-join.service';
import { buildGroupMessagePreviews, sendGroupMessages } from './group-send.service';

const createGroupSchema = z.object({
  title: z.string().trim().min(1).max(100),
});

const listGroupsSchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const createGroupEventSchema = z.object({
  title: z.string().trim().min(1).max(100),
  category: z
    .enum(GROUP_EVENT_CATEGORIES as unknown as [string, ...string[]])
    .optional()
    .nullable(),
  member_ids: z.array(z.string().uuid()).default([]),
});

const addEventMembersSchema = z.object({
  member_ids: z.array(z.string().uuid()).default([]),
});

const disputeGroupMemberSchema = z.object({
  note: z.string().max(200).optional(),
});

const markGroupMemberPaidSchema = z.object({
  payment_method: z.enum(['cash', 'zelle', 'bank_transfer', 'other']),
  note: z.string().max(200).optional(),
});

const e164Regex = /^\+[1-9]\d{7,14}$/;

const manualMemberSchema = z
  .object({
    display_name: z.string().trim().min(1).max(100),
    phone_e164: z.string().regex(e164Regex, 'Must be a valid E.164 phone number').optional(),
    join_method: z.enum(['manual_phone', 'manual_name_only']),
  })
  .superRefine((data, ctx) => {
    if (data.join_method === 'manual_phone' && !data.phone_e164) {
      ctx.addIssue({
        code: 'custom',
        message: 'phone_e164 is required when join_method is manual_phone',
        path: ['phone_e164'],
      });
    }
    if (data.join_method === 'manual_name_only' && data.phone_e164) {
      ctx.addIssue({
        code: 'custom',
        message: 'phone_e164 must not be provided for manual_name_only members',
        path: ['phone_e164'],
      });
    }
  });

function validationError(res: Response, issues: z.ZodIssue[]): void {
  res.status(400).json({
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details: issues,
    },
  });
}

export async function handleGroupJoinPreview(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = req.params.token;
    if (!token) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Join token is required' },
      });
      return;
    }

    const preview = await getGroupJoinPreview(token);
    res.status(200).json(preview);
  } catch (err) {
    next(err);
  }
}

export async function handleGroupAppJoin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = req.params.token;
    if (!token) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Join token is required' },
      });
      return;
    }

    const result = await appJoinGroup(token, req.user!.id);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleCreateGroup(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = createGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      validationError(res, parsed.error.issues);
      return;
    }

    const created = await createGroup(req.user!.id, { title: parsed.data.title });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
}

export async function handleListGroups(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = listGroupsSchema.safeParse(req.query);
    if (!parsed.success) {
      validationError(res, parsed.error.issues);
      return;
    }

    const result = await listGroups(req.user!.id, parsed.data);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleGetGroup(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    if (!groupId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id is required' },
      });
      return;
    }

    const group = await getGroupById(req.user!.id, groupId);
    res.status(200).json(group);
  } catch (err) {
    next(err);
  }
}

export async function handleDeleteGroup(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    if (!groupId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id is required' },
      });
      return;
    }

    await deleteGroup(req.user!.id, groupId);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}

export async function handleAddManualGroupMember(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    if (!groupId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id is required' },
      });
      return;
    }

    const parsed = manualMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      validationError(res, parsed.error.issues);
      return;
    }

    const created = await addManualGroupMember(req.user!.id, groupId, parsed.data);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
}

export async function handleCreateGroupEvent(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    if (!groupId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id is required' },
      });
      return;
    }

    const parsed = createGroupEventSchema.safeParse(req.body);
    if (!parsed.success) {
      validationError(res, parsed.error.issues);
      return;
    }

    const created = await createGroupEvent(req.user!.id, groupId, {
      title: parsed.data.title,
      category: parsed.data.category,
      member_ids: parsed.data.member_ids,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
}

export async function handleAddMembersToGroupEvent(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    const eventId = req.params.eventId;
    if (!groupId || !eventId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id and event id are required' },
      });
      return;
    }

    const parsed = addEventMembersSchema.safeParse(req.body);
    if (!parsed.success) {
      validationError(res, parsed.error.issues);
      return;
    }

    const result = await syncGroupEventMembers(
      req.user!.id,
      groupId,
      eventId,
      parsed.data.member_ids,
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handlePreviewGroupMessages(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    if (!groupId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id is required' },
      });
      return;
    }

    const result = await buildGroupMessagePreviews(req.user!.id, groupId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleSendGroupMessages(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    if (!groupId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id is required' },
      });
      return;
    }

    const result = await sendGroupMessages(req.user!.id, groupId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleGetGroupMember(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    const memberId = req.params.memberId;
    if (!groupId || !memberId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id and member id are required' },
      });
      return;
    }

    const result = await getGroupMemberDetail(req.user!.id, groupId, memberId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleMarkGroupMemberPaid(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    const memberId = req.params.memberId;
    if (!groupId || !memberId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id and member id are required' },
      });
      return;
    }

    const parsed = markGroupMemberPaidSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      validationError(res, parsed.error.issues);
      return;
    }

    const result = await markGroupMemberPaid(req.user!.id, groupId, memberId, parsed.data);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleDisputeGroupMember(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    const memberId = req.params.memberId;
    if (!groupId || !memberId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id and member id are required' },
      });
      return;
    }

    const parsed = disputeGroupMemberSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      validationError(res, parsed.error.issues);
      return;
    }

    const result = await disputeGroupMemberPayment(
      req.user!.id,
      groupId,
      memberId,
      parsed.data,
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function handleRemoveGroupMember(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const groupId = req.params.id;
    const memberId = req.params.memberId;
    if (!groupId || !memberId) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Group id and member id are required' },
      });
      return;
    }

    await removeGroupMember(req.user!.id, groupId, memberId);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
