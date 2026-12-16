export type MessageReplyAvailability = 'available' | 'checking' | 'offline' | 'unsupported';

export const messageReplyNotice = {
  checking: 'Waiting for your computer to confirm message tagging.',
  offline: 'Reconnect to your computer to use this tag.',
  unsupported: 'Update Lucidity on your computer to tag earlier messages.',
} satisfies Record<Exclude<MessageReplyAvailability, 'available'>, string>;
