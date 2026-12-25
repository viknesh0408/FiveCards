import { LocalNotifications } from '@capacitor/local-notifications';

const REMINDER_MESSAGES = [
  '👑 King is waiting for you, game time!',
  '🃏 The Joker card is set. Are you ready to play?',
  '⏱️ Quick 5-minute match? Your seat is waiting!',
  '🏆 Show off your card skills! Jump in now.',
  '🔔 Time to declare "5 Cards"! Can you get a correct tick?',
  '🌟 A new round is starting. Beat the bots or play online!',
  '🃏 The deck is shuffled. Time for a quick match!',
  '👑 Ready to defeat the King? Join the table now!'
];

/**
 * Checks/requests notifications permission and schedules 3 random daily notifications.
 */
export async function setupLocalNotifications(): Promise<void> {
  // Only run inside native Capacitor mobile apps
  if (!(window as unknown as { Capacitor?: unknown }).Capacitor) {
    return;
  }

  try {
    // 1. Check and request notification permissions
    const permission = await LocalNotifications.checkPermissions();
    if (permission.display !== 'granted') {
      const requestResult = await LocalNotifications.requestPermissions();
      if (requestResult.display !== 'granted') {
        console.log('Local notifications permission denied.');
        return;
      }
    }

    // 2. Cancel previously scheduled notifications to reset clean slots
    await LocalNotifications.cancel({ 
      notifications: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }] 
    });

    // 3. Shuffle messages and select 5 distinct random ones
    const shuffled = [...REMINDER_MESSAGES].sort(() => 0.5 - Math.random());

    // 4. Schedule five daily reminders
    const slots = [
      { id: 1, hour: 9, minute: 30 },
      { id: 2, hour: 12, minute: 30 },
      { id: 3, hour: 15, minute: 15 },
      { id: 4, hour: 18, minute: 0 },
      { id: 5, hour: 21, minute: 0 },
    ];

    await LocalNotifications.schedule({
      notifications: slots.map((slot, index) => ({
        id: slot.id,
        title: 'Five Cards',
        body: shuffled[index],
        smallIcon: 'ic_notification',
        largeIcon: 'ic_notification_large',
        iconColor: '#FBBF24',
        schedule: {
          on: { hour: slot.hour, minute: slot.minute },
          repeats: true,
        },
      })),
    });

    console.log('Local notifications scheduled successfully!');
  } catch (e) {
    console.error('Failed to configure local notifications:', e);
  }
}
