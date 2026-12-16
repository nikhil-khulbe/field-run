import { User } from '../models';

export interface PushMessage {
  title: string;
  body: string;
  data: { jobId: string };
}

export type Notifier = (userId: string, message: PushMessage) => Promise<void>;

/** Sends through Expo's push service. A failed push never fails the request that caused it. */
export const expoNotifier: Notifier = async (userId, message) => {
  try {
    const user = await User.findById(userId).lean();
    if (!user?.pushToken) return;
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: user.pushToken, ...message }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    console.warn('Push notification failed:', error);
  }
};
