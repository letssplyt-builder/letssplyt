import type { LinkingOptions } from '@react-navigation/native';
import * as Linking from 'expo-linking';
import { useAuthStore } from '../store/authStore';
import { useJoinStore } from '../store/joinStore';
import { isExpoRuntimeUrl, parseJoinPath } from './joinDeepLink';
import { navigationRef } from './navigationRef';
import type { RootStackParamList } from './types';

const APP_DOMAIN = process.env.EXPO_PUBLIC_APP_DOMAIN ?? 'letssplyt.com';

function extractJoinFromUrl(url: string) {
  try {
    const parsed = Linking.parse(url);
    return parseJoinPath(parsed.path ?? '');
  } catch {
    return null;
  }
}

function handleJoinDeepLink(url: string): string | null {
  const parsed = extractJoinFromUrl(url);
  if (!parsed) return url;

  const { token, kind } = parsed;
  useJoinStore.getState().setPendingJoinToken(token, kind);

  const screen = kind === 'group' ? 'GroupAppJoin' : 'AppJoin';
  const isAuthenticated = Boolean(useAuthStore.getState().session?.access_token);
  if (isAuthenticated && navigationRef.isReady()) {
    navigationRef.navigate(screen, { token });
    return url;
  }

  if (!isAuthenticated && navigationRef.isReady()) {
    navigationRef.navigate('PhoneEntry', { joinToken: token });
    return null;
  }

  return isAuthenticated ? url : null;
}

export const linking: LinkingOptions<RootStackParamList> = {
  prefixes: [
    Linking.createURL('/'),
    `https://${APP_DOMAIN}`,
    `https://staging.${APP_DOMAIN}`,
    'letssplyt://',
  ],
  config: {
    screens: {
      GroupAppJoin: 'join/g/:token',
      AppJoin: 'join/:token',
      MainTabs: {
        screens: {
          EventsTab: {
            screens: {
              EventDetail: 'events/:eventId',
            },
          },
          GroupsTab: {
            screens: {
              GroupDetail: 'groups/:groupId',
            },
          },
        },
      },
    },
  },
  async getInitialURL() {
    const url = await Linking.getInitialURL();
    if (!url || isExpoRuntimeUrl(url)) return null;
    return handleJoinDeepLink(url);
  },
  subscribe(listener) {
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (isExpoRuntimeUrl(url)) return;
      const handled = handleJoinDeepLink(url);
      if (handled) listener(handled);
    });
    return () => subscription.remove();
  },
};
