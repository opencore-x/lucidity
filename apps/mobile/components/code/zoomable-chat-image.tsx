import * as React from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { clampImageOffset, imageSwipeStep } from '@/lib/codeImageGestures';

export function ZoomableChatImage({ uri, name, move }: {
  uri?: string;
  name: string;
  move: (step: -1 | 1) => void;
}) {
  const size = useSharedValue({ width: 0, height: 0 });
  const image = useSharedValue({ width: 0, height: 0 });
  const zoom = useSharedValue(1);
  const offset = useSharedValue({ x: 0, y: 0 });
  const pinchStart = useSharedValue({ zoom: 1, x: 0, y: 0, focalX: 0, focalY: 0 });
  const panStart = useSharedValue({ x: 0, y: 0, zoom: 1 });
  const pinching = useSharedValue(false);
  const pinched = useSharedValue(false);

  const pinch = Gesture.Pinch()
    .onStart(event => {
      pinching.value = true;
      pinched.value = true;
      pinchStart.value = { zoom: zoom.value, ...offset.value, focalX: event.focalX, focalY: event.focalY };
    })
    .onUpdate(event => {
      const start = pinchStart.value;
      const viewport = size.value;
      const next = Math.max(1, Math.min(4, start.zoom * event.scale));
      const ratio = next / start.zoom;
      zoom.value = next;
      offset.value = clampImageOffset({
        x: event.focalX - viewport.width / 2 - (start.focalX - viewport.width / 2 - start.x) * ratio,
        y: event.focalY - viewport.height / 2 - (start.focalY - viewport.height / 2 - start.y) * ratio,
      }, next, viewport, image.value);
    })
    .onFinalize(() => { pinching.value = false; });
  const pan = Gesture.Pan()
    .maxPointers(1)
    .onBegin(event => {
      pinched.value = pinching.value || event.numberOfPointers > 1;
      panStart.value = { ...offset.value, zoom: zoom.value };
    })
    .onTouchesDown(event => {
      if (event.numberOfTouches > 1) pinched.value = true;
    })
    .onUpdate(event => {
      const start = panStart.value;
      if (start.zoom <= 1 || pinched.value) return;
      offset.value = clampImageOffset({ x: start.x + event.translationX, y: start.y + event.translationY },
        zoom.value, size.value, image.value);
    })
    .onEnd((event, success) => {
      if (!success) return;
      const step = imageSwipeStep(event.translationX, event.translationY, Math.max(zoom.value, panStart.value.zoom), pinched.value);
      if (step) scheduleOnRN(move, step);
    });
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.value.x }, { translateY: offset.value.y }, { scale: zoom.value }],
  }));
  return (
    <GestureDetector gesture={Gesture.Simultaneous(pan, pinch)}>
      <View collapsable={false} style={styles.surface} onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        const next = { width, height };
        size.value = next;
        offset.value = clampImageOffset(offset.value, zoom.value, next, image.value);
      }}>
        {uri && <Animated.Image accessibilityLabel={name} source={{ uri }} resizeMode="contain" style={[styles.image, style]}
          onLoad={e => {
            const source = e.nativeEvent.source;
            if (!source) return;
            const { width, height } = source;
            const next = { width, height };
            image.value = next;
            offset.value = clampImageOffset(offset.value, zoom.value, size.value, next);
          }} />}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  surface: { flex: 1, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
});
