import { useSessionCalendar } from './usSession';
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type DailyRefreshSchedule = 'scheduled' | 'off' | 'restricted' | 'unavailable';

type DailyRefreshModule = {
  coreCloseMinute(day: string): number;
  queueNewsContinuation(requestedAt: number): Promise<void>;
  addListener(event: 'connectionRestored', listener: () => void): { remove(): void };
  getMorningTiming(): Promise<{ nextAt: number; lastStart: number; running: boolean }>;
  isFirstInstall(): Promise<boolean>;
  setCloseEnabled(enabled: boolean): Promise<void>;
  canNotify(): boolean;
  takeCloseOpen(): string | null;
  lastCloseSession(): { day: string; previous: string; closeAt: number };
  showCloseNotification(token: string, day: string, body: string): boolean;
  pickRefreshTime(minute: number): Promise<number | null>;
  setEnabled(enabled: boolean, times: number[]): Promise<void>;
  getSchedule(): Promise<Exclude<DailyRefreshSchedule, 'unavailable'>>;
  isRunActive(token: string): boolean;
  readLegacySnapshot(): Promise<string | null>;
  extractQuotePage(blobId: string, offset: number, size: number): Promise<string>;
  finishRun(token: string, succeeded: boolean): void;
};

export const dailyRefreshModule = Platform.OS === 'android'
  ? requireOptionalNativeModule<DailyRefreshModule>('SignalDailyRefresh')
  : null;

if (dailyRefreshModule?.coreCloseMinute) useSessionCalendar(day => dailyRefreshModule.coreCloseMinute(day));

export async function setDailyRefreshEnabled(enabled: boolean, times: number[]): Promise<void> {
  await dailyRefreshModule?.setEnabled(enabled, times);
}

export async function getDailyRefreshSchedule(): Promise<DailyRefreshSchedule> {
  return dailyRefreshModule?.getSchedule().catch(() => 'unavailable' as const) ?? 'unavailable';
}
