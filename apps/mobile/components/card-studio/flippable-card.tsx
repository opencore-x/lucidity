import * as React from 'react';
import { Alert } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { DEFAULT_CARD_PREFERENCES, type CardStyle, type StyledCardId } from '@lucidity/shared';
import { useCardStudio } from '@/hooks/useCardStudio';

const CardFlipContext = React.createContext<{
  style: CardStyle;
  flip: () => void;
  disabled: boolean;
  saving: boolean;
} | null>(null);

export const useCardFlip = () => React.useContext(CardFlipContext);

/** One mounted card: turning it never resets its local state or duplicates data actions. */
export function FlippableCard({
  id,
  instanceId = id,
  children,
}: {
  id: StyledCardId;
  instanceId?: string;
  children: (style: CardStyle) => React.ReactNode;
}) {
  const studio = useCardStudio();
  const defaultStyle = studio.data?.preferences.styles[id];
  const remembered = studio.syncState.faces[instanceId];
  const savedStyle = remembered?.defaultStyle === defaultStyle ? remembered.face : defaultStyle;
  const reduceMotion = useReducedMotion();
  const rotation = useSharedValue(0);
  const initialized = React.useRef(!!savedStyle);
  const lastStyle = React.useRef(savedStyle);
  const inFlight = React.useRef(false);
  const [turning, setTurning] = React.useState(false);
  const [face, setFace] = React.useState({
    style: savedStyle ?? DEFAULT_CARD_PREFERENCES.styles[id],
    turn: 0,
  });
  const finish = React.useCallback(() => {
    inFlight.current = false;
    setTurning(false);
  }, []);
  const reveal = React.useCallback((style: CardStyle) => {
    setFace((previous) => ({ style, turn: previous.turn + 1 }));
  }, []);

  const turnTo = React.useCallback(
    (style: CardStyle) => {
      lastStyle.current = style;
      if (reduceMotion) {
        setFace({ style, turn: 0 });
        finish();
        return;
      }
      inFlight.current = true;
      setTurning(true);
      rotation.set(
        withTiming(90, { duration: 150, easing: Easing.in(Easing.quad) }, (finished) => {
          if (finished) scheduleOnRN(reveal, style);
        })
      );
    },
    [reduceMotion, finish, rotation, reveal]
  );
  React.useEffect(() => {
    if (!savedStyle) return;
    if (!initialized.current) {
      initialized.current = true;
      lastStyle.current = savedStyle;
      setFace({ style: savedStyle, turn: 0 });
    } else if (savedStyle !== lastStyle.current) turnTo(savedStyle);
  }, [savedStyle, turnTo]);

  // React commits the new content while the surface is edge-on. Only then reveal it.
  React.useLayoutEffect(() => {
    if (!face.turn || reduceMotion) return;
    rotation.set(-90);
    rotation.set(
      withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) }, (finished) => {
        if (finished) scheduleOnRN(finish);
      })
    );
  }, [face.turn, reduceMotion, rotation, finish]);

  React.useEffect(() => () => cancelAnimation(rotation), [rotation]);
  const animated = useAnimatedStyle(() => ({
    transform: [{ perspective: 1000 }, { rotateY: `${rotation.get()}deg` }],
  }));
  const disabled = !studio.hydrated || turning;
  const flip = () => {
    if (disabled || inFlight.current) return;
    const next = face.style === 'glance' ? 'act' : 'glance';
    turnTo(next); // Animation starts in this event, without any network request.
    void studio.store
      .setFace(instanceId, next, defaultStyle ?? DEFAULT_CARD_PREFERENCES.styles[id])
      .catch(() =>
        Alert.alert('Couldn’t remember this view', 'Check available storage and try again.')
      );
  };
  return (
    <CardFlipContext.Provider value={{ style: face.style, flip, disabled, saving: false }}>
      <Animated.View
        testID={`flippable-${instanceId}`}
        pointerEvents={turning ? 'none' : 'auto'}
        style={[{ flex: 1 }, animated]}>
        {children(face.style)}
      </Animated.View>
    </CardFlipContext.Provider>
  );
}
