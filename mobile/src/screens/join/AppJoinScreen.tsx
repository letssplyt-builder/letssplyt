import { useCallback, useEffect, useMemo, useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { FadeSlideIn } from '../../components/auth/FadeSlideIn';
import { PrimaryButton } from '../../components/PrimaryButton';
import type { RootStackParamList } from '../../navigation/types';
import { getApiErrorCode, isApiRequestError } from '../../services/api';
import * as joinService from '../../services/join.service';
import { useAuthStore } from '../../store/authStore';
import { useJoinStore } from '../../store/joinStore';
import { useTheme } from '../../theme/ThemeContext';
import type { Theme } from '../../theme/types';

type Props =
  | NativeStackScreenProps<RootStackParamList, 'AppJoin'>
  | NativeStackScreenProps<RootStackParamList, 'GroupAppJoin'>;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    content: {
      flex: 1,
      justifyContent: 'center',
      paddingHorizontal: 28,
    },
    kicker: {
      color: theme.ink2,
      fontSize: 14,
      fontWeight: '600',
      marginBottom: 8,
      textTransform: 'uppercase',
      letterSpacing: 1,
      fontFamily: theme.fontBody,
    },
    title: {
      color: theme.ink,
      fontSize: 32,
      fontWeight: '800',
      marginBottom: 8,
      fontFamily: theme.fontDisplay,
    },
    subtitle: {
      color: theme.ink2,
      fontSize: 16,
      marginBottom: 16,
      fontFamily: theme.fontBody,
    },
    body: {
      color: theme.ink2,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: theme.fontBody,
    },
    footer: {
      gap: 12,
    },
    error: {
      color: theme.bad,
      fontSize: 14,
      textAlign: 'center',
      fontFamily: theme.fontBody,
    },
  });
}

export function AppJoinScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { token } = route.params;
  const isGroup = route.name === 'GroupAppJoin';
  const user = useAuthStore((state) => state.user);
  const [eventName, setEventName] = useState<string | null>(null);
  const [creatorName, setCreatorName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    useJoinStore.getState().setPendingJoinToken(token, isGroup ? 'group' : 'event');
  }, [isGroup, token]);

  useEffect(() => {
    let cancelled = false;

    async function loadPreview() {
      setLoading(true);
      setError(null);
      try {
        const preview = isGroup
          ? await joinService.fetchGroupJoinPreview(token)
          : await joinService.fetchJoinPreview(token);
        if (cancelled) return;

        const name = 'groupName' in preview ? preview.groupName : preview.eventName;
        if (!preview.joinable) {
          navigation.replace('AppLocked', {
            creatorName: preview.creatorName,
            eventName: name,
          });
          return;
        }

        setEventName(name);
        setCreatorName(preview.creatorName);
      } catch (err) {
        if (cancelled) return;
        if (isApiRequestError(err)) {
          setError(err.message);
        } else {
          setError('Could not load this event. Check the link and try again.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadPreview();
    return () => {
      cancelled = true;
    };
  }, [isGroup, navigation, token]);

  const handleJoin = useCallback(async () => {
    setJoining(true);
    setError(null);
    try {
      if (isGroup) {
        const result = await joinService.appJoinGroup(token);
        useJoinStore.getState().clearPendingJoinToken();
        navigation.replace('AppJoined', {
          groupId: result.groupId,
          eventName: result.groupName,
          kind: 'group',
        });
        return;
      }

      const result = await joinService.appJoinEvent(token);
      useJoinStore.getState().clearPendingJoinToken();
      navigation.replace('AppJoined', {
        eventId: result.eventId,
        eventName: result.eventName,
        kind: 'event',
      });
    } catch (err) {
      const code = getApiErrorCode(err);
      if (code === 'GROUP_IS_LOCKED') {
        navigation.replace('AppLocked', {
          creatorName: creatorName ?? undefined,
          eventName: eventName ?? undefined,
        });
        return;
      }
      if (code === 'ALREADY_JOINED') {
        navigation.replace('AppJoined', {
          eventId: isGroup ? undefined : '',
          groupId: isGroup ? '' : undefined,
          eventName: eventName ?? (isGroup ? 'this trip' : 'this event'),
          kind: isGroup ? 'group' : 'event',
        });
        return;
      }
      if (isApiRequestError(err)) {
        setError(err.message);
      } else {
        setError('Could not join this event. Try again.');
      }
    } finally {
      setJoining(false);
    }
  }, [creatorName, eventName, isGroup, navigation, token]);

  const displayName = user?.display_name ?? 'you';

  return (
    <AuthGradientLayout
      bottomSafeArea="system"
      contentStyle={styles.content}
      footer={
        <FadeSlideIn delay={180}>
          <View style={styles.footer}>
            <PrimaryButton
              label={joining ? 'Joining…' : `Join as ${displayName} →`}
              onPress={() => void handleJoin()}
              disabled={loading || joining || !eventName}
              loading={joining}
              accessibilityLabel={`Join ${eventName ?? 'event'} as ${displayName}`}
            />
            {error ? (
              <Text style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
          </View>
        </FadeSlideIn>
      }
    >
      {loading ? (
        <ActivityIndicator color={theme.ink} size="large" />
      ) : (
        <FadeSlideIn>
          <Text style={styles.kicker}>You&apos;re invited</Text>
          <Text style={styles.title}>{eventName}</Text>
          <Text style={styles.subtitle}>
            Hosted by {creatorName ?? 'someone'}
          </Text>
          <Text style={styles.body}>
            {isGroup
              ? 'Tap join to join this trip. The organiser will see you in real time.'
              : 'Tap join to join this event. The organiser will see you in real time.'}
          </Text>
        </FadeSlideIn>
      )}
    </AuthGradientLayout>
  );
}
