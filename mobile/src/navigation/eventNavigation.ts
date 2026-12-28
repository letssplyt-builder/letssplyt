import {
  CommonActions,
  type NavigationProp,
  type ParamListBase,
} from '@react-navigation/native';
import type { MainTabParamList } from './types';
import { logNavigationWarning } from '../utils/navigationLog';

/** Find the bottom-tab navigator (Dashboard / Events / Groups). */
export function getTabNavigation(
  navigation: NavigationProp<ParamListBase>,
): NavigationProp<MainTabParamList> | undefined {
  let current: NavigationProp<ParamListBase> | undefined = navigation;

  while (current) {
    const state = current.getState?.();
    if (
      state?.routeNames?.includes('HomeTab') &&
      state?.routeNames?.includes('EventsTab')
    ) {
      return current as NavigationProp<MainTabParamList>;
    }
    current = current.getParent?.() as NavigationProp<ParamListBase> | undefined;
  }

  return undefined;
}

/** Always open event detail on the Events stack (single source of truth for event flows). */
export function openEventDetail(
  navigation: NavigationProp<ParamListBase>,
  eventId: string,
): void {
  const tabNavigation = getTabNavigation(navigation);
  if (tabNavigation) {
    tabNavigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId } });
    return;
  }

  const state = navigation.getState?.();
  if (state?.routeNames?.includes('EventDetail')) {
    navigation.navigate('EventDetail', { eventId });
    return;
  }

  logNavigationWarning('openEventDetail: could not resolve Events stack navigator');
}

/** Open a trip on the Groups stack, keeping the Groups list under it for Back. */
export function openGroupDetail(
  navigation: NavigationProp<ParamListBase>,
  groupId: string,
  role?: 'creator' | 'member',
): void {
  const tabNavigation = getTabNavigation(navigation);
  if (tabNavigation) {
    tabNavigation.navigate('GroupsTab', {
      screen: 'GroupDetail',
      params: { groupId, role },
      initial: false,
    });
    return;
  }

  const state = navigation.getState?.();
  if (state?.routeNames?.includes('GroupDetail')) {
    navigation.navigate('GroupDetail', { groupId, role });
    return;
  }

  logNavigationWarning('openGroupDetail: could not resolve Groups stack navigator');
}

/** Group Details back control always lands on the Groups list, not the previous tab. */
export function closeGroupDetailToList(navigation: NavigationProp<ParamListBase>): void {
  const state = navigation.getState?.();
  if (state?.routeNames?.includes('Groups')) {
    navigation.navigate('Groups');
    return;
  }

  const tabNavigation = getTabNavigation(navigation);
  if (tabNavigation) {
    tabNavigation.navigate('GroupsTab', { screen: 'Groups' });
    return;
  }

  logNavigationWarning('closeGroupDetailToList: could not resolve Groups list');
}

/** After first-time QR from event create, land on event detail instead of the list/dashboard. */
export function closePostCreateQrAndOpenEventDetail(
  navigation: NavigationProp<ParamListBase>,
  eventId: string,
  dismissQr: () => void,
): void {
  dismissQr();
  openEventDetail(navigation, eventId);
}

/**
 * Leave the inbox without leaving a deep stack, then open the event on EventsTab.
 */
export function navigateFromNotification(
  navigation: NavigationProp<ParamListBase>,
  eventId: string,
): void {
  const state = navigation.getState?.();
  const routeNames = state?.routeNames ?? [];

  if (routeNames.includes('Events') && routeNames.includes('EventDetail')) {
    navigation.dispatch(
      CommonActions.reset({
        index: 1,
        routes: [
          { name: 'Events' },
          { name: 'EventDetail', params: { eventId } },
        ],
      }),
    );
    return;
  }

  if (routeNames.includes('Home')) {
    if ((state?.index ?? 0) > 0) {
      navigation.dispatch(
        CommonActions.reset({
          index: 0,
          routes: [{ name: 'Home' }],
        }),
      );
    }

    const tabNavigation = getTabNavigation(navigation);
    if (tabNavigation) {
      tabNavigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId } });
      return;
    }
  }

  openEventDetail(navigation, eventId);
}

/** Switch to the Dashboard tab (Home stack root). */
export function navigateToHomeTab(navigation: NavigationProp<ParamListBase>): void {
  const tabNavigation = getTabNavigation(navigation);
  if (tabNavigation) {
    tabNavigation.navigate('HomeTab', { screen: 'Home' });
    return;
  }

  logNavigationWarning('navigateToHomeTab: tab navigator not found');
}

/**
 * After message delivery, collapse the Events stack to [Events, EventDetail].
 * Prevents deep stacks (Split Review, Preview, etc.) from accumulating.
 */
export function finishEventFlowToEventDetail(
  navigation: NavigationProp<ParamListBase>,
  eventId: string,
): void {
  navigation.dispatch(
    CommonActions.reset({
      index: 1,
      routes: [
        { name: 'Events' },
        { name: 'EventDetail', params: { eventId } },
      ],
    }),
  );
}
