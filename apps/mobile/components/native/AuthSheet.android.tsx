import * as React from 'react';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { AUTH_COLORS } from '@/components/native/authTokens';
import { useAuthSheetStore } from '@/stores/authSheetStore';
import { SignInForm } from '@/components/sign-in-form';
import { SecondFactorForm } from '@/components/second-factor-form';
import { SignUpForm } from '@/components/sign-up-form';
import { VerifyEmailForm } from '@/components/verify-email-form';
import { ForgotPasswordForm } from '@/components/forgot-password-form';
import { ResetPasswordForm } from '@/components/reset-password-form';

/**
 * Android twin of the signed-out forms in one bottom sheet.
 *
 * The iOS notes hold unchanged: they were five routes (sign-in pushed forgot-password pushed
 * reset-password, sign-up presented as a modal that pushed verify-email), each one replacing the
 * whole screen so the artwork behind them was only ever visible for a frame. Here the step swaps
 * inside the sheet and the hero stays where it is.
 *
 * `@gorhom/bottom-sheet` rather than the shim's `Modal` stand-in, because a real sheet is a real
 * sheet: it drags, it flings, it settles, and it sizes itself to the step it is showing.
 * `BottomSheetModalProvider` is already mounted at the root (`app/_layout.tsx`), so this portals
 * out of the landing's layout the same way the iOS sheet's zero-height host does.
 *
 * THE KEYBOARD. `android/gradle.properties` sets `edgeToEdgeEnabled=true`, so the window is not
 * resized for the IME and anything docked at the bottom is simply behind the keys. gorhom's
 * `interactive` behaviour does not depend on that resize: `useAnimatedKeyboard` measures the
 * keyboard from `keyboardDidShow`'s `endCoordinates` and lifts the sheet by the overlap, which is
 * exactly what `TaskComposer.android.tsx` does by hand for the composer bar. So the two halves of
 * the app solve this the same way, one of them just gets it from the library.
 *
 * Which is why `android_keyboardInputMode` is spelled out below rather than left to the default.
 * The obvious-looking value is `adjustResize`, and it is the one that breaks this: gorhom reads it
 * as "the window will resize, so I need not move", zeroes `heightWithinContainer` and skips the
 * lift entirely (`BottomSheet.tsx`, the `KEYBOARD_INPUT_MODE.adjustResize` branch). Under
 * edge-to-edge nothing then moves at all and the fields sit under the keyboard.
 *
 * Note also that the fields have to be `BottomSheetTextInput`s for any of this to fire at all —
 * see `AuthTextField` in `AuthForm.android.tsx`, which is where that trap is written down.
 */
export function AuthSheet() {
  const step = useAuthSheetStore((s) => s.step);
  const close = useAuthSheetStore((s) => s.close);
  const insets = useSafeAreaInsets();

  // A callback ref rather than `useRef<BottomSheetModal>`: the package exports the component as a
  // value but not as a type, so there is no name to instantiate the ref with.
  const sheet = React.useRef<{ present: () => void; dismiss: () => void } | null>(null);

  /**
   * Whether the modal is currently mounted, tracked separately because the store's `step` is not
   * enough to answer it. A `dismiss()` on a modal that has never been presented does not early
   * exit — it walks into the dismissal path, marks the sheet DISMISSING and asks the provider to
   * unmount a key that was never queued — so the first render of a signed-out screen must not
   * call it, and neither must the render that follows a swipe-down (where the modal has already
   * taken itself down and only the store is catching up).
   */
  const presented = React.useRef(false);

  React.useEffect(() => {
    if (step && !presented.current) {
      presented.current = true;
      sheet.current?.present();
    } else if (!step && presented.current) {
      presented.current = false;
      sheet.current?.dismiss();
    }
  }, [step]);

  const handleDismiss = React.useCallback(() => {
    presented.current = false;
    close();
  }, [close]);

  const renderBackdrop = React.useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        // Material's scrim, and it has to be dark enough to read against the aurora rather than
        // against a white page — the bloom behind this sheet is the brightest thing in the app.
        opacity={0.6}
        pressBehavior="close"
      />
    ),
    []
  );

  return (
    <BottomSheetModal
      ref={(r) => {
        sheet.current = r;
      }}
      // Fires on any real dismissal: a swipe down, a scrim tap, or the `dismiss()` above. Closing
      // from JS re-enters here and sets a step that is already null, which costs nothing.
      onDismiss={handleDismiss}
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.sheet}
      handleIndicatorStyle={styles.handle}
      // Each step is a different height, and a sheet that sizes to its contents is what makes
      // swapping them read as one sheet changing rather than several sheets.
      enableDynamicSizing
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustPan">
      {/* A scroll view rather than a plain `BottomSheetView`, which the content would fit inside
          on any phone at the default text size. It is the other two cases this is for: a short
          screen with the keyboard up, and a large display-size setting, either of which can push
          the three-field sign-up step past what is left of the screen. Dynamic sizing still
          measures it, so the sheet is content-height until there is genuinely more content than
          room, and only then does it scroll. */}
      <BottomSheetScrollView
        keyboardShouldPersistTaps="handled"
        bounces={false}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 16 }]}>
        {step === 'sign-in' ? <SignInForm /> : null}
        {step === 'second-factor' ? <SecondFactorForm /> : null}
        {step === 'sign-up' ? <SignUpForm /> : null}
        {step === 'verify-email' ? <VerifyEmailForm /> : null}
        {step === 'forgot-password' ? <ForgotPasswordForm /> : null}
        {step === 'reset-password' ? <ResetPasswordForm /> : null}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  /** Material `surfaceContainer`. The fields sit one step above it on `surfaceContainerHigh`,
   *  which is the ladder `lib/androidTheme.ts` names and the shim paints its cards from. */
  sheet: { backgroundColor: AUTH_COLORS.sheet },
  handle: { backgroundColor: AUTH_COLORS.handle, width: 32 },
  content: { paddingHorizontal: 20, paddingTop: 4 },
});
