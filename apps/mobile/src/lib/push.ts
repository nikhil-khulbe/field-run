/** Push on new or changed jobs. Works once the EAS project and Firebase are set up. */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { api, syncNow } from '../sync/device';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

async function register() {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  if (!Device.isDevice || !projectId) return;

  await Notifications.setNotificationChannelAsync('default', {
    name: 'Jobs',
    importance: Notifications.AndroidImportance.HIGH,
  });
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) return;
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  await api.registerDevice(data);
}

/** A push only says "look again": the data itself comes through the normal pull. */
export function startPush(): () => void {
  void register().catch((error) => console.warn('Push is not available:', error));
  const received = Notifications.addNotificationReceivedListener(() => void syncNow());
  const opened = Notifications.addNotificationResponseReceivedListener(() => void syncNow());
  return () => {
    received.remove();
    opened.remove();
  };
}
