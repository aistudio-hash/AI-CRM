// The notification context of the app is not needed to test the Sales Motivation section: it only reads "the list changed" from it.
const none: never[] = [];
export const useNotifications = () => ({ notifications: none });
