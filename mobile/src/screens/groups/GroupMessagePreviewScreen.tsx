import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type {
  GroupMessagePreviewItem,
  GroupMessageSkipReason,
  GroupMessageSkippedItem,
} from '@letssplyt/shared/group.types';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { PaymentHandleRequiredSheet } from '../../components/profile/PaymentHandleRequiredSheet';
import { PrimaryButton } from '../../components/PrimaryButton';
import { splitActionBarFooterStyle } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import type { GroupsStackParamList } from '../../navigation/types';
import { isApiRequestError } from '../../services/api';
import * as groupService from '../../services/group.service';
import { useProfileStore } from '../../store/profileStore';
import { useTheme } from '../../theme/ThemeContext';
import type { Theme } from '../../theme/types';
import { avatarColorFromName, formatSplitMoney } from '../splits/splitEntry.utils';

type Props = NativeStackScreenProps<GroupsStackParamList, 'GroupMessagePreview'>;

const SKIP_LABELS: Record<GroupMessageSkipReason, string> = {
  zero_share: '$0 share',
  no_phone: 'No phone',
  opt_out: 'Opted out',
};

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    layout: {
      paddingHorizontal: 0,
    },
    scroll: {
      paddingHorizontal: 20,
      paddingBottom: 24,
    },
    hint: {
      fontSize: 12,
      color: theme.ink2,
      marginBottom: 12,
      fontFamily: theme.fontBody,
    },
    pickerRow: {
      gap: 12,
      paddingBottom: 16,
    },
    pickerItem: {
      alignItems: 'center',
      width: 56,
    },
    pickerAvatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: 'transparent',
    },
    pickerAvatarSelected: {
      width: 50,
      height: 50,
      borderRadius: 25,
      borderWidth: 3,
    },
    pickerAvatarText: {
      color: theme.ink,
      fontWeight: '800',
      fontSize: 16,
    },
    pickerName: {
      marginTop: 6,
      fontSize: 10,
      color: theme.ink3,
      textAlign: 'center',
      fontFamily: theme.fontBody,
    },
    viewedDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.good,
      marginTop: 4,
    },
    card: {
      backgroundColor: theme.surfaceStrong,
      borderRadius: theme.radius,
      padding: 18,
      borderWidth: 1,
      borderColor: theme.line,
    },
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 14,
      gap: 12,
    },
    cardAvatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardAvatarText: {
      color: theme.ink,
      fontWeight: '800',
      fontSize: 16,
    },
    cardHeaderText: {
      flex: 1,
    },
    cardName: {
      fontSize: 16,
      fontWeight: '800',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    cardAmount: {
      fontSize: 13,
      color: theme.ink2,
      marginTop: 2,
      fontFamily: theme.fontBody,
    },
    channelPill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.line,
    },
    channelPillText: {
      fontSize: 11,
      fontWeight: '700',
      color: theme.ink2,
      fontFamily: theme.fontBody,
    },
    breakdownLinkCard: {
      borderRadius: theme.radiusSm,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.line,
      padding: 12,
      marginBottom: 14,
    },
    breakdownLinkCardPressed: {
      opacity: 0.8,
    },
    breakdownLinkTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    breakdownLinkSubtitle: {
      fontSize: 12,
      color: theme.ink2,
      marginTop: 4,
      fontFamily: theme.fontBody,
    },
    breakdownLinkUrl: {
      fontSize: 11,
      color: theme.accent,
      marginTop: 8,
      fontFamily: theme.fontBody,
    },
    messageText: {
      fontSize: 14,
      lineHeight: 22,
      color: theme.ink2,
      fontFamily: theme.fontBody,
    },
    skippedSection: {
      marginTop: 20,
      borderRadius: theme.radius,
      backgroundColor: theme.surfaceStrong,
      borderWidth: 1,
      borderColor: theme.line,
      padding: 16,
      gap: 10,
    },
    skippedTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    skippedRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 12,
    },
    skippedName: {
      flex: 1,
      fontSize: 14,
      color: theme.ink2,
      fontFamily: theme.fontBody,
    },
    skippedReason: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.ink3,
      fontFamily: theme.fontBody,
    },
    emptyCard: {
      backgroundColor: theme.surfaceStrong,
      borderRadius: theme.radius,
      padding: 18,
      borderWidth: 1,
      borderColor: theme.line,
    },
    emptyText: {
      fontSize: 15,
      lineHeight: 22,
      color: theme.ink2,
      fontFamily: theme.fontBody,
    },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
    },
    loadingText: {
      marginTop: 12,
      color: theme.ink2,
      fontSize: 15,
      fontFamily: theme.fontBody,
    },
    errorText: {
      color: theme.bad,
      fontSize: 15,
      textAlign: 'center',
      marginBottom: 12,
      fontFamily: theme.fontBody,
    },
    retryBtn: {
      paddingVertical: 10,
      paddingHorizontal: 16,
      backgroundColor: theme.surfaceStrong,
      borderRadius: theme.radiusSm,
      borderWidth: 1,
      borderColor: theme.line,
    },
    retryText: {
      color: theme.accent,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
    sendErrorBanner: {
      backgroundColor: theme.warnSoft,
      borderRadius: theme.radiusSm,
      borderWidth: 1,
      borderColor: theme.warn,
      padding: 12,
      marginBottom: 12,
    },
    sendErrorText: {
      color: theme.bad,
      fontSize: 14,
      fontWeight: '600',
      fontFamily: theme.fontBody,
    },
    sendErrorAction: {
      marginTop: 4,
      color: theme.ink2,
      fontSize: 12,
      fontWeight: '600',
      fontFamily: theme.fontBody,
    },
  });
}

export function GroupMessagePreviewScreen({ navigation, route }: Props) {
  const { groupId } = route.params;
  const { rawBottom } = useAppInsets();
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [previews, setPreviews] = useState<GroupMessagePreviewItem[]>([]);
  const [skipped, setSkipped] = useState<GroupMessageSkippedItem[]>([]);
  const [currency, setCurrency] = useState('USD');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [viewedIds, setViewedIds] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [showHandleSheet, setShowHandleSheet] = useState(false);
  const handles = useProfileStore((state) => state.handles);
  const loadProfile = useProfileStore((state) => state.loadProfile);

  const loadPreviews = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await groupService.fetchGroupMessagePreviews(groupId);
      setPreviews(response.previews);
      setSkipped(response.skipped);
      setCurrency(response.currency);
      if (response.previews.length > 0) {
        setViewedIds(new Set([response.previews[0].member_id]));
        setSelectedIndex(0);
      }
    } catch (err) {
      const message = isApiRequestError(err)
        ? err.message
        : "Couldn't load message previews. Try again.";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void loadPreviews();
  }, [loadPreviews]);

  useEffect(() => {
    void loadProfile().finally(() => setProfileReady(true));
  }, [loadProfile]);

  const needsHandle = profileReady && previews.length > 0 && handles.length === 0;

  useEffect(() => {
    if (needsHandle) {
      setShowHandleSheet(true);
    }
  }, [needsHandle]);

  const selected = previews[selectedIndex];

  const selectMember = (index: number) => {
    setSelectedIndex(index);
    const memberId = previews[index]?.member_id;
    if (memberId) {
      setViewedIds((prev) => new Set(prev).add(memberId));
    }
  };

  const handleSendAll = async () => {
    if (needsHandle) {
      setShowHandleSheet(true);
      return;
    }

    setSending(true);
    setSendError(null);
    try {
      await groupService.sendGroupMessages(groupId);
      navigation.goBack();
    } catch (err) {
      if (isApiRequestError(err) && err.code === 'PAYMENT_HANDLE_REQUIRED') {
        setShowHandleSheet(true);
      }
      const message = isApiRequestError(err)
        ? err.message
        : 'Messages failed to send. Tap to retry.';
      setSendError(message);
    } finally {
      setSending(false);
    }
  };

  const sendLabel = previews.length === 0 ? 'Send anyway' : 'Send to all →';

  return (
    <AuthGradientLayout
      contentStyle={styles.layout}
      footerStyle={splitActionBarFooterStyle(rawBottom)}
      footer={
        <PrimaryButton
          label={sendLabel}
          loading={sending}
          disabled={loading || Boolean(error) || sending || needsHandle}
          onPress={() => void handleSendAll()}
          accessibilityLabel={previews.length === 0 ? 'Send anyway' : 'Send to all'}
          variant="inverse"
        />
      }
    >
      <StatusBar style="light" />
      <ScreenTopBar title="Preview" onBack={() => navigation.goBack()} />

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.accent} />
          <Text style={styles.loadingText}>Preparing your messages…</Text>
        </View>
      ) : error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => void loadPreviews()} style={styles.retryBtn}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          {sendError ? (
            <Pressable onPress={() => void handleSendAll()} style={styles.sendErrorBanner}>
              <Text style={styles.sendErrorText}>{sendError}</Text>
              <Text style={styles.sendErrorAction}>Tap to retry</Text>
            </Pressable>
          ) : null}

          {previews.length > 0 ? (
            <>
              <Text style={styles.hint}>Tap a member to preview their message</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pickerRow}
              >
                {previews.map((row, index) => {
                  const isSelected = index === selectedIndex;
                  const isViewed = viewedIds.has(row.member_id);
                  const avatarColor = avatarColorFromName(row.display_name);
                  return (
                    <Pressable
                      key={row.member_id}
                      onPress={() => selectMember(index)}
                      accessibilityRole="button"
                      accessibilityLabel={`Preview message for ${row.display_name}`}
                      style={styles.pickerItem}
                    >
                      <View
                        style={[
                          styles.pickerAvatar,
                          { backgroundColor: avatarColor },
                          isSelected && styles.pickerAvatarSelected,
                          isSelected && { borderColor: avatarColor },
                        ]}
                      >
                        <Text style={styles.pickerAvatarText}>
                          {row.display_name.slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.pickerName,
                          isSelected && { color: avatarColor, fontWeight: '700' },
                        ]}
                      >
                        {row.display_name}
                      </Text>
                      {isViewed ? <View style={styles.viewedDot} /> : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                No one will get a text. $0 shares and people without a phone are skipped. Sending
                still closes the join QR.
              </Text>
            </View>
          )}

          {selected ? (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View
                  style={[
                    styles.cardAvatar,
                    { backgroundColor: avatarColorFromName(selected.display_name) },
                  ]}
                >
                  <Text style={styles.cardAvatarText}>
                    {selected.display_name.slice(0, 1).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.cardHeaderText}>
                  <Text style={styles.cardName}>{selected.display_name}</Text>
                  <Text style={styles.cardAmount}>
                    {formatSplitMoney(selected.amount_owed, currency)}
                  </Text>
                </View>
                <View style={styles.channelPill}>
                  <Text style={styles.channelPillText}>
                    {selected.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}
                  </Text>
                </View>
              </View>

              {selected.breakdown_url ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={`Open split breakdown for ${selected.display_name}`}
                  onPress={() => Linking.openURL(selected.breakdown_url)}
                  style={({ pressed }) => [
                    styles.breakdownLinkCard,
                    pressed && styles.breakdownLinkCardPressed,
                  ]}
                >
                  <Text style={styles.breakdownLinkTitle}>Split breakdown</Text>
                  <Text style={styles.breakdownLinkSubtitle}>
                    Opens the same table guests see in SMS — their row highlighted.
                  </Text>
                  <Text style={styles.breakdownLinkUrl} numberOfLines={2}>
                    {selected.breakdown_url}
                  </Text>
                </Pressable>
              ) : null}

              <Text style={styles.messageText}>{selected.message_text}</Text>
            </View>
          ) : null}

          {skipped.length > 0 ? (
            <View style={styles.skippedSection}>
              <Text style={styles.skippedTitle}>Won&apos;t be texted</Text>
              {skipped.map((row) => (
                <View key={row.member_id} style={styles.skippedRow}>
                  <Text style={styles.skippedName}>{row.display_name}</Text>
                  <Text style={styles.skippedReason}>{SKIP_LABELS[row.reason]}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </ScrollView>
      )}
      <PaymentHandleRequiredSheet
        visible={showHandleSheet && needsHandle}
        onSaved={() => setShowHandleSheet(false)}
      />
    </AuthGradientLayout>
  );
}
