import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { GroupsListScreen } from '../screens/groups/GroupsListScreen';
import { GroupDetailScreen } from '../screens/groups/GroupDetailScreen';
import { GroupAddExpenseScreen } from '../screens/groups/GroupAddExpenseScreen';
import { GroupExpenseDetailScreen } from '../screens/groups/GroupExpenseDetailScreen';
import { GroupMemberDetailScreen } from '../screens/groups/GroupMemberDetailScreen';
import { GroupMessagePreviewScreen } from '../screens/groups/GroupMessagePreviewScreen';
import { NotificationsScreen } from '../screens/notifications/NotificationsScreen';
import { ItemReviewScreen } from '../screens/receipts/ItemReviewScreen';
import { ReceiptPreviewScreen } from '../screens/receipts/ReceiptPreviewScreen';
import { ReceiptScanScreen } from '../screens/receipts/ReceiptScanScreen';
import { SplitEntryScreen } from '../screens/splits/SplitEntryScreen';
import { SplitReviewScreen } from '../screens/splits/SplitReviewScreen';
import type { GroupsStackParamList } from './types';

const GroupsStack = createNativeStackNavigator<GroupsStackParamList>();

export function GroupsStackNavigator() {
  return (
    <GroupsStack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
      <GroupsStack.Screen name="Groups" component={GroupsListScreen} />
      <GroupsStack.Screen name="Notifications" component={NotificationsScreen} />
      <GroupsStack.Screen name="GroupDetail" component={GroupDetailScreen} />
      <GroupsStack.Screen name="GroupAddExpense" component={GroupAddExpenseScreen} />
      <GroupsStack.Screen name="GroupExpenseDetail" component={GroupExpenseDetailScreen} />
      <GroupsStack.Screen name="GroupMessagePreview" component={GroupMessagePreviewScreen} />
      <GroupsStack.Screen name="GroupMemberDetail" component={GroupMemberDetailScreen} />
      <GroupsStack.Screen name="ReceiptScan" component={ReceiptScanScreen} />
      <GroupsStack.Screen name="ReceiptPreview" component={ReceiptPreviewScreen} />
      <GroupsStack.Screen name="ItemReview" component={ItemReviewScreen} />
      <GroupsStack.Screen name="SplitEntry" component={SplitEntryScreen} />
      <GroupsStack.Screen name="SplitReview" component={SplitReviewScreen} />
    </GroupsStack.Navigator>
  );
}
