import { describe, expect, it, jest } from '@jest/globals';
import { NavigationContainer } from '@react-navigation/native';
import { render, screen } from '@testing-library/react-native';
import { MainTabNavigator } from '../../navigation/MainTabNavigator';

jest.mock('../../services/notifications.service', () => ({
  fetchUnreadNotificationCount: jest.fn(async () => ({ unread_count: 0 })),
  fetchNotifications: jest.fn(async () => ({ notifications: [] })),
  markNotificationRead: jest.fn(async () => undefined),
}));

jest.mock('../../navigation/HomeStackNavigator', () => {
  const { View } = require('react-native');
  return { HomeStackNavigator: () => <View /> };
});
jest.mock('../../navigation/EventsStackNavigator', () => {
  const { View } = require('react-native');
  return { EventsStackNavigator: () => <View /> };
});
jest.mock('../../navigation/GroupsStackNavigator', () => {
  const { View } = require('react-native');
  return { GroupsStackNavigator: () => <View /> };
});
jest.mock('../../navigation/SettingsStackNavigator', () => {
  const { View } = require('react-native');
  return { SettingsStackNavigator: () => <View /> };
});

describe('MainTabNavigator', () => {
  it('shows four tabs including Groups', () => {
    render(
      <NavigationContainer>
        <MainTabNavigator />
      </NavigationContainer>,
    );

    expect(screen.getByText('Dashboard')).toBeTruthy();
    expect(screen.getByText('Events')).toBeTruthy();
    expect(screen.getByText('Groups')).toBeTruthy();
    expect(screen.getByText('Settings')).toBeTruthy();
  });
});
