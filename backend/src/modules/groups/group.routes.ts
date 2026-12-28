import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requireGroupAccess } from '../../middleware/requireGroupAccess';
import {
  handleAddManualGroupMember,
  handleAddMembersToGroupEvent,
  handleCreateGroup,
  handleCreateGroupEvent,
  handleDeleteGroup,
  handleDisputeGroupMember,
  handleGetGroup,
  handleGetGroupMember,
  handleGroupAppJoin,
  handleGroupJoinPreview,
  handleListGroups,
  handleMarkGroupMemberPaid,
  handlePreviewGroupMessages,
  handleRemoveGroupMember,
  handleSendGroupMessages,
} from './group.controller';

const router = Router();
const requireOwner = requireGroupAccess('owner');
const requireMember = requireGroupAccess('member');

router.get('/join/:token/preview', (req, res, next) => {
  void handleGroupJoinPreview(req, res, next);
});

router.use(authenticate);

router.post('/join/:token', handleGroupAppJoin);
router.get('/', handleListGroups);
router.post('/', handleCreateGroup);
router.get('/:id', requireMember, handleGetGroup);
router.delete('/:id', requireOwner, handleDeleteGroup);
router.post('/:id/events/:eventId/members', requireOwner, handleAddMembersToGroupEvent);
router.post('/:id/events', requireOwner, handleCreateGroupEvent);
router.get('/:id/messages/preview', requireOwner, handlePreviewGroupMessages);
router.post('/:id/send', requireOwner, handleSendGroupMessages);
router.post('/:id/members/manual', requireOwner, handleAddManualGroupMember);
router.get('/:id/members/:memberId', requireMember, handleGetGroupMember);
router.delete('/:id/members/:memberId', requireOwner, handleRemoveGroupMember);
router.post('/:id/settlement/cash/:memberId', requireOwner, handleMarkGroupMemberPaid);
router.post('/:id/settlement/:memberId/dispute', requireOwner, handleDisputeGroupMember);

export default router;
