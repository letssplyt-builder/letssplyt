import { Router } from 'express';
import { getGroupSplitBreakdownPage } from './group-breakdown.controller';

const router = Router();

router.get('/:token', getGroupSplitBreakdownPage);

export default router;
