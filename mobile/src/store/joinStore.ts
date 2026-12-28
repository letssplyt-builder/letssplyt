import { create } from 'zustand';
import type { JoinDeepLinkKind } from '../navigation/joinDeepLink';

interface JoinState {
  pendingJoinToken: string | null;
  pendingJoinKind: JoinDeepLinkKind;
  setPendingJoinToken: (token: string | null, kind?: JoinDeepLinkKind) => void;
  clearPendingJoinToken: () => void;
}

export const useJoinStore = create<JoinState>((set) => ({
  pendingJoinToken: null,
  pendingJoinKind: 'event',
  setPendingJoinToken: (token, kind) =>
    set((state) => ({
      pendingJoinToken: token,
      pendingJoinKind: token ? (kind ?? state.pendingJoinKind) : 'event',
    })),
  clearPendingJoinToken: () => set({ pendingJoinToken: null, pendingJoinKind: 'event' }),
}));
