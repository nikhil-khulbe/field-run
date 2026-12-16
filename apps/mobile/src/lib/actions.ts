/** User actions: one local write, then a sync shortly after. */
import * as Haptics from 'expo-haptics';
import { Alert } from 'react-native';
import { ActionError } from '../db/repository';
import { syncSoon } from '../sync/device';
import { showToast } from './toast';

const MESSAGES: Record<ActionError['code'], string> = {
  NOT_FOUND: 'This job is no longer assigned to you.',
  ILLEGAL_TRANSITION: 'This job has already moved on.',
  JOB_CANCELLED: 'This job was cancelled.',
  NO_PROOF: 'Add a photo and a signature first.',
};

export function perform(write: () => void): boolean {
  try {
    write();
  } catch (error) {
    const message =
      error instanceof ActionError ? MESSAGES[error.code] : 'Could not save. Try again.';
    if (!(error instanceof ActionError)) console.error(error);
    Alert.alert('Not saved', message);
    return false;
  }
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  showToast('Saved on this phone');
  syncSoon();
  return true;
}
