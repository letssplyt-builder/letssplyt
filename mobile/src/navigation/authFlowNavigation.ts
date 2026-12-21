import type { RootStackParamList } from './types';

/** Post-login stack target — used by RootNavigator reset after OTP / unlock. */
export function resolveAuthenticatedRoute(
  pendingBiometricOptIn: boolean,
  pendingJoinToken: string | null,
  needsPushPermission: boolean,
  needsPaymentHandlePrompt = false,
  pendingJoinKind: 'event' | 'group' = 'event',
): keyof RootStackParamList {
  if (pendingBiometricOptIn) return 'BiometricOptIn';
  if (pendingJoinToken) return pendingJoinKind === 'group' ? 'GroupAppJoin' : 'AppJoin';
  if (needsPushPermission) return 'PushPermission';
  if (needsPaymentHandlePrompt) return 'PaymentHandlePrompt';
  return 'MainTabs';
}
