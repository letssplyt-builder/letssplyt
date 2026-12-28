import type { NavigatorScreenParams } from '@react-navigation/native';
import type { PaymentProvider } from '@letssplyt/shared/profile.types';
import type { ReceiptParseResponse } from '@letssplyt/shared/receipt.types';

export type HomeStackParamList = {
  Home: undefined;
  Notifications: undefined;
  MemberDetail: { userId: string };
  GuestDetail: { phoneHash: string };
};

/** Receipt scan + split screens shared by Events and Groups stacks. */
export type ReceiptSplitFlowParamList = {
  ReceiptScan: { eventId: string };
  ReceiptPreview: { eventId: string; imageUri: string };
  ItemReview: {
    eventId: string;
    storagePath: string;
    parseResult: ReceiptParseResponse;
    /** `edit` = opened from Edit share; `initial` = first scan flow */
    flow?: 'initial' | 'edit';
  };
  SplitEntry: { eventId: string; mode?: 'itemised' | 'manual' };
  SplitReview: { eventId: string };
};

export type GroupsStackParamList = {
  Groups: undefined;
  Notifications: undefined;
  GroupDetail: { groupId: string; role?: 'creator' | 'member' };
  GroupAddExpense: { groupId: string };
  GroupExpenseDetail: {
    eventId: string;
    groupId: string;
    /** After creating an expense, open scan or enter total on top of details. */
    start?: 'scan' | 'enter';
  };
  GroupMessagePreview: { groupId: string };
  GroupMemberDetail: { groupId: string; memberId: string };
} & ReceiptSplitFlowParamList;

export type EventsStackParamList = {
  Events: undefined;
  Notifications: undefined;
  EventDetail: { eventId: string };
} & ReceiptSplitFlowParamList & {
  MessagePreview: { eventId: string };
  DeliveryTracking: {
    eventId: string;
    sendResults?: Array<{
      participant_id: string;
      status: 'sent' | 'skipped_opt_out' | 'skipped_no_phone' | 'skipped_zero_share' | 'failed';
      twilio_sid?: string;
    }>;
  };
};

export type LegalDocumentScreenParams = { document: 'terms' | 'privacy' };

export type SettingsStackParamList = {
  Settings: undefined;
  Appearance: undefined;
  Profile: { toastMessage?: string } | undefined;
  AddHandle: {
    handleId?: string;
    provider?: PaymentProvider;
    handleValue?: string;
  };
  DeleteWarn: undefined;
  DeleteConfirm: undefined;
  Deleted: undefined;
  LegalDocument: LegalDocumentScreenParams;
};

/** @deprecated Use SettingsStackParamList */
export type ProfileStackParamList = SettingsStackParamList;

export type MainTabParamList = {
  HomeTab: NavigatorScreenParams<HomeStackParamList> | undefined;
  EventsTab: NavigatorScreenParams<EventsStackParamList> | undefined;
  GroupsTab: NavigatorScreenParams<GroupsStackParamList> | undefined;
  SettingsTab: NavigatorScreenParams<SettingsStackParamList> | undefined;
};

export type RootStackParamList = {
  Welcome: undefined;
  PhoneEntry: { initialPhone?: string; joinToken?: string };
  OTPVerify: {
    phoneE164: string;
    accountExists?: boolean;
    joinToken?: string;
  };
  PushPermission: undefined;
  PaymentHandlePrompt: undefined;
  BiometricOptIn: undefined;
  BiometricLock: undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  AppJoin: { token: string };
  GroupAppJoin: { token: string };
  AppJoined: { eventId?: string; groupId?: string; eventName: string; kind?: 'event' | 'group' };
  AppLocked: { creatorName?: string; eventName?: string };
  LegalDocument: LegalDocumentScreenParams;
};

/** @deprecated Use RootStackParamList */
export type AuthStackParamList = RootStackParamList;
