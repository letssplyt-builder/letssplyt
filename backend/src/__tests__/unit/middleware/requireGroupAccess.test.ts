import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { requireGroupAccess } from '../../../middleware/requireGroupAccess';

jest.mock('../../../modules/groups/group.service', () => ({
  fetchGroupRow: jest.fn(),
  assertGroupOwner: jest.fn(() => Promise.resolve()),
  assertGroupAccess: jest.fn(() => Promise.resolve()),
}));

import {
  assertGroupAccess,
  assertGroupOwner,
  fetchGroupRow,
} from '../../../modules/groups/group.service';

const GROUP_ID = 'group-11111111-1111-1111-1111-111111111111';
const USER_ID = 'user-11111111-1111-1111-1111-111111111111';
const GROUP_ROW = { id: GROUP_ID, payer_id: USER_ID, title: 'Tahoe', status: 'open' };

describe('requireGroupAccess middleware', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(fetchGroupRow).mockResolvedValue(GROUP_ROW as never);
  });

  function createApp(level: 'owner' | 'member'): express.Express {
    const app = express();
    app.use((req, _res, next) => {
      req.user = { id: USER_ID, email: 'user@test.local' };
      next();
    });
    app.get('/groups/:id', requireGroupAccess(level), (req, res) => {
      res.json({ groupId: req.group?.id });
    });
    return app;
  }

  it('loads group and attaches req.group for owner access', async () => {
    const app = createApp('owner');
    const response = await request(app).get(`/groups/${GROUP_ID}`);
    expect(response.status).toBe(200);
    expect(response.body.groupId).toBe(GROUP_ID);
    expect(assertGroupOwner).toHaveBeenCalledWith(GROUP_ROW, USER_ID);
    expect(assertGroupAccess).not.toHaveBeenCalled();
  });

  it('uses member access check when level is member', async () => {
    const app = createApp('member');
    const response = await request(app).get(`/groups/${GROUP_ID}`);
    expect(response.status).toBe(200);
    expect(assertGroupAccess).toHaveBeenCalledWith(GROUP_ROW, USER_ID);
    expect(assertGroupOwner).not.toHaveBeenCalled();
  });
});
