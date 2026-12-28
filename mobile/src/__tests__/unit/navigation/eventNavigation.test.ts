import { CommonActions } from '@react-navigation/native';
import {
  closeGroupDetailToList,
  closePostCreateQrAndOpenEventDetail,
  navigateFromNotification,
  navigateToHomeTab,
  openEventDetail,
  openGroupDetail,
} from '../../../navigation/eventNavigation';

function createMockNavigation(routeNames: string[], index = 0, parent?: unknown) {
  const dispatch = jest.fn();
  const navigate = jest.fn();
  const getState = jest.fn(() => ({
    routeNames,
    index,
    routes: routeNames.map((name, routeIndex) => ({
      name,
      key: `${name}-${routeIndex}`,
    })),
  }));

  const navigation = {
    dispatch,
    navigate,
    getState,
    getParent: jest.fn(() => parent),
  };

  return { navigation, dispatch, navigate };
}

describe('eventNavigation', () => {
  it('openEventDetail switches to EventsTab when tab navigator is available', () => {
    const tabNavigate = jest.fn();
    const tabNavigation = {
      navigate: tabNavigate,
      getState: jest.fn(() => ({
        routeNames: ['HomeTab', 'EventsTab', 'SettingsTab'],
        index: 0,
      })),
      getParent: jest.fn(),
    };
    const { navigation } = createMockNavigation(['Home', 'Notifications'], 1, tabNavigation);

    openEventDetail(navigation as never, 'event-1');

    expect(tabNavigate).toHaveBeenCalledWith('EventsTab', {
      screen: 'EventDetail',
      params: { eventId: 'event-1' },
    });
  });

  it('navigateFromNotification resets Home stack and opens EventsTab event detail', () => {
    const tabNavigate = jest.fn();
    const tabNavigation = {
      navigate: tabNavigate,
      getState: jest.fn(() => ({
        routeNames: ['HomeTab', 'EventsTab', 'SettingsTab'],
        index: 0,
      })),
      getParent: jest.fn(),
    };
    const { navigation, dispatch } = createMockNavigation(['Home', 'Notifications'], 1, tabNavigation);

    navigateFromNotification(navigation as never, 'event-42');

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.reset({
        index: 0,
        routes: [{ name: 'Home' }],
      }),
    );
    expect(tabNavigate).toHaveBeenCalledWith('EventsTab', {
      screen: 'EventDetail',
      params: { eventId: 'event-42' },
    });
  });

  it('navigateFromNotification resets Events stack when opened from Events notifications', () => {
    const { navigation, dispatch } = createMockNavigation(
      ['Events', 'Notifications', 'EventDetail'],
      1,
    );

    navigateFromNotification(navigation as never, 'event-99');

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.reset({
        index: 1,
        routes: [
          { name: 'Events' },
          { name: 'EventDetail', params: { eventId: 'event-99' } },
        ],
      }),
    );
  });

  it('navigateToHomeTab uses tab navigator', () => {
    const tabNavigate = jest.fn();
    const tabNavigation = {
      navigate: tabNavigate,
      getState: jest.fn(() => ({
        routeNames: ['HomeTab', 'EventsTab', 'SettingsTab'],
        index: 2,
      })),
      getParent: jest.fn(),
    };
    const { navigation } = createMockNavigation(['Settings', 'Profile'], 0, tabNavigation);

    navigateToHomeTab(navigation as never);

    expect(tabNavigate).toHaveBeenCalledWith('HomeTab', { screen: 'Home' });
  });

  it('openGroupDetail keeps the Groups list under GroupDetail', () => {
    const tabNavigate = jest.fn();
    const tabNavigation = {
      navigate: tabNavigate,
      getState: jest.fn(() => ({
        routeNames: ['HomeTab', 'EventsTab', 'GroupsTab'],
        index: 0,
      })),
      getParent: jest.fn(),
    };
    const { navigation } = createMockNavigation(['Home', 'MemberDetail'], 1, tabNavigation);

    openGroupDetail(navigation as never, 'group-1', 'creator');

    expect(tabNavigate).toHaveBeenCalledWith('GroupsTab', {
      screen: 'GroupDetail',
      params: { groupId: 'group-1', role: 'creator' },
      initial: false,
    });
  });

  it('closeGroupDetailToList opens the Groups list on the Groups stack', () => {
    const { navigation, navigate } = createMockNavigation(['Groups', 'GroupDetail'], 1);

    closeGroupDetailToList(navigation as never);

    expect(navigate).toHaveBeenCalledWith('Groups');
  });

  it('closePostCreateQrAndOpenEventDetail dismisses QR then opens event detail', () => {
    const tabNavigate = jest.fn();
    const tabNavigation = {
      navigate: tabNavigate,
      getState: jest.fn(() => ({
        routeNames: ['HomeTab', 'EventsTab', 'SettingsTab'],
        index: 0,
      })),
      getParent: jest.fn(),
    };
    const { navigation } = createMockNavigation(['Home'], 0, tabNavigation);
    const dismissQr = jest.fn();

    closePostCreateQrAndOpenEventDetail(navigation as never, 'event-new', dismissQr);

    expect(dismissQr).toHaveBeenCalledTimes(1);
    expect(tabNavigate).toHaveBeenCalledWith('EventsTab', {
      screen: 'EventDetail',
      params: { eventId: 'event-new' },
    });
  });
});
