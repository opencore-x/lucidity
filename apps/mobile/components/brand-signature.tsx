import { Image, View } from 'react-native';

/** Original head/star and wordmark artwork, with transparent counters and clear space. */
export function BrandSignature() {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Lucidity"
      style={{ alignItems: 'center', gap: 24 }}>
      {/* Balance the head's visual weight; keep the wordmark geometrically centered. */}
      <Image
        source={require('@/assets/images/splash.png')}
        accessible={false}
        resizeMode="contain"
        style={{ width: 144, height: 144, transform: [{ translateX: -6 }] }}
      />
      <Image
        source={require('@/assets/images/lucidity-wordmark.png')}
        accessible={false}
        resizeMode="contain"
        style={{ width: 203, height: 82 }}
      />
    </View>
  );
}
