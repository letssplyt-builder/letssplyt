import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requireGroupAccess } from '../../middleware/requireGroupAccess';
import {
  handleAddManualGroupMember,
  handleCreateGroup,
  handleDeleteGroup,
  handleGetGroup,
  handleListGroups,
  handleRemoveGroupMember,
} from './group.controller';

const router = Router();
const requireOwner = requireGroupAccess('owner');
const requireMember = requireGroupAccess('member');

router.use(authenticate);

router.get('/', handleListGroups);
router.post('/', handleCreateGroup);
router.get('/:id', requireMember, handleGetGroup);
router.delete('/:id', requireOwner, handleDeleteGroup);
router.post('/:id/members/manual', requireOwner, handleAddManualGroupMember);
router.delete('/:id/members/:memberId', requireOwner, handleRemoveGroupMember);

export default router;
