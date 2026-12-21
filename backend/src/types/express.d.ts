import type { User } from '@supabase/supabase-js';
import type { EventRowWithReceiptFields } from '../modules/events/event.service';
import type { GroupRow } from '../modules/groups/group.service';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      user?: Pick<User, 'id' | 'email'> | null;
      /** Event row loaded by requireEventAccess middleware for the current request. */
      event?: EventRowWithReceiptFields;
      /** Group row loaded by requireGroupAccess middleware for the current request. */
      group?: GroupRow;
    }
  }
}

export {};
