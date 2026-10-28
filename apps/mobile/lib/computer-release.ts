import { ComputerClientSchema } from '@lucidity/shared';

// Release automation assigns an immutable catalog identity per native/OTA build.
// Unenrolled and development builds may observe progress without raising a target.
const configured = process.env.EXPO_OS === 'ios' ? process.env.EXPO_PUBLIC_IOS_COMPUTER_RELEASE_ID
  : process.env.EXPO_OS === 'android' ? process.env.EXPO_PUBLIC_ANDROID_COMPUTER_RELEASE_ID : undefined;
export const COMPUTER_RELEASE_ID = !__DEV__ && configured && ComputerClientSchema.shape.releaseId.safeParse(configured).success
  ? configured : null;
