import type {
  CreateGroupResponse,
  GroupDetailResponse,
  GroupListItem,
  GroupListRole,
} from '@letssplyt/shared/group.types';
import { create } from 'zustand';
import * as groupService from '../services/group.service';

interface GroupState {
  groups: GroupListItem[];
  nextCursor: string | null;
  hasMore: boolean;
  currentGroup: GroupDetailResponse | null;
  viewerRole: GroupListRole | null;
  isLoadingGroups: boolean;
  isLoadingDetail: boolean;
  isCreating: boolean;
  loadError: string | null;
  createError: string | null;
  createModalOpen: boolean;
  /** Set while recording an in-group expense so Split Review returns here, not MessagePreview. */
  activeExpenseGroupId: string | null;
  loadGroups: (refresh?: boolean) => Promise<void>;
  createGroup: (title: string) => Promise<CreateGroupResponse>;
  loadGroupDetail: (groupId: string, role?: GroupListRole) => Promise<void>;
  openCreateModal: () => void;
  closeCreateModal: () => void;
  resetCurrentGroup: () => void;
  setActiveExpenseGroupId: (groupId: string) => void;
  clearActiveExpenseGroupId: () => void;
}

export const useGroupStore = create<GroupState>((set, get) => ({
  groups: [],
  nextCursor: null,
  hasMore: false,
  currentGroup: null,
  viewerRole: null,
  isLoadingGroups: false,
  isLoadingDetail: false,
  isCreating: false,
  loadError: null,
  createError: null,
  createModalOpen: false,
  activeExpenseGroupId: null,

  loadGroups: async (refresh = false) => {
    set({ isLoadingGroups: true, loadError: null });
    try {
      const cursor = refresh ? undefined : get().nextCursor ?? undefined;
      const page = await groupService.fetchGroups(cursor);
      const prior = refresh ? [] : get().groups;
      set({
        groups: refresh ? page.groups : [...prior, ...page.groups],
        nextCursor: page.next_cursor,
        hasMore: page.has_more,
        isLoadingGroups: false,
      });
    } catch (err) {
      set({
        isLoadingGroups: false,
        loadError: err instanceof Error ? err.message : 'Could not load trips.',
      });
      throw err;
    }
  },

  createGroup: async (title) => {
    set({ isCreating: true, createError: null });
    try {
      const created = await groupService.createGroup(title);
      const listItem: GroupListItem = {
        id: created.id,
        title: created.title,
        status: created.status,
        currency: created.currency,
        created_at: new Date().toISOString(),
        role: 'creator',
      };
      set((state) => ({
        groups: [listItem, ...state.groups],
        isCreating: false,
        createModalOpen: false,
        viewerRole: 'creator',
      }));
      return created;
    } catch (err) {
      set({
        isCreating: false,
        createError: err instanceof Error ? err.message : "Couldn't create trip. Try again.",
      });
      throw err;
    }
  },

  loadGroupDetail: async (groupId, role) => {
    const keepVisible = get().currentGroup?.id === groupId && get().currentGroup != null;
    if (!keepVisible) {
      set({ isLoadingDetail: true });
    }
    try {
      const detail = await groupService.fetchGroupById(groupId);
      const fromList = get().groups.find((group) => group.id === groupId)?.role;
      set({
        currentGroup: detail,
        viewerRole: role ?? fromList ?? get().viewerRole,
        isLoadingDetail: false,
      });
    } catch (err) {
      set({ isLoadingDetail: false });
      throw err;
    }
  },

  openCreateModal: () => set({ createModalOpen: true, createError: null }),
  closeCreateModal: () => set({ createModalOpen: false, createError: null }),
  resetCurrentGroup: () => set({ currentGroup: null, viewerRole: null }),
  setActiveExpenseGroupId: (groupId) => set({ activeExpenseGroupId: groupId }),
  clearActiveExpenseGroupId: () => set({ activeExpenseGroupId: null }),
}));
