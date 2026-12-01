import AsyncStorage from '@react-native-async-storage/async-storage';
import { createBriefActivity, type ReadablePage } from './briefActivity';

export const briefActivity = createBriefActivity(AsyncStorage);
export function markPageRead(page: ReadablePage) {
  void briefActivity.markRead(page).catch(() => {});
}
