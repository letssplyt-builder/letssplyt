import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { GroupsListScreen } from '../screens/groups/GroupsListScreen';
import { GroupDetailScreen } from '../screens/groups/GroupDetailScreen';
import { NotificationsScreen } from '../screens/notifications/NotificationsScreen';
import type { GroupsStackParamList } from './types';

const GroupsStack = createNativeStackNavigator<GroupsStackParamList>();

export function GroupsStackNavigator() {
  return (
    <GroupsStack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
      <GroupsStack.Screen name="Groups" component={GroupsListScreen} />
      <GroupsStack.Screen name="Notifications" component={NotificationsScreen} />
      <GroupsStack.Screen name="GroupDetail" component={GroupDetailScreen} />
    </GroupsStack.Navigator>
  );
}
