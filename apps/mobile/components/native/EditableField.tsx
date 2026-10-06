import * as React from 'react';
import { Alert } from 'react-native';
import { TextField, useNativeState } from '@expo/ui/swift-ui';
import type { TextFieldRef } from '@expo/ui/swift-ui';
import { disabled } from '@/lib/ui/modifiers';

/**
 * Always-editable native `TextField` for inline title / name / description editing.
 * Native-state backed, so keystrokes don't re-render the tree; the latest value is
 * read directly and committed on blur (`onFocusChange(false)`) only if
 * it changed. Remount via `key` (e.g. per entity id) so the field resets to a new
 * value with no mid-focus `setText` races. `allowEmpty=false` reverts an emptied
 * field back to `value`.
 *
 * Shared by GlobalTaskSheet and GlobalProjectSheet.
 */
export function EditableField({
  value,
  onCommit,
  allowEmpty = false,
  multiline = false,
  placeholder,
  autoFocus = false,
  onFocusEnter,
  onFocusLeave,
  modifiers: extraModifiers = [],
}: {
  value: string;
  /** A false result keeps the draft open after a failed save. */
  onCommit: (text: string) => void | boolean | Promise<void | boolean>;
  allowEmpty?: boolean;
  multiline?: boolean;
  placeholder?: string;
  // Focus on mount — used when the field is revealed by a tap (e.g. tap-to-edit).
  autoFocus?: boolean;
  // Lets the parent show a "Done" affordance while editing; `blur` dismisses + commits.
  onFocusEnter?: (blur: () => void) => void;
  onFocusLeave?: () => void;
  modifiers?: React.ComponentProps<typeof TextField>['modifiers'];
}) {
  const textState = useNativeState(value);
  const ref = React.useRef<TextFieldRef>(null);
  const [saving, setSaving] = React.useState(false);
  const savingRef = React.useRef(false);
  const finishedRef = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const commit = async () => {
    if (!mounted.current || savingRef.current || finishedRef.current) return;
    const trimmed = textState.get().trim();
    if (!allowEmpty && !trimmed) {
      void ref.current?.setText(value);
    } else if (trimmed !== value.trim()) {
      savingRef.current = true;
      setSaving(true);
      try {
        if ((await onCommit(trimmed)) === false) return;
      } catch (error) {
        if (mounted.current)
          Alert.alert(
            'Could not save',
            error instanceof Error
              ? error.message
              : 'Your text is kept here. Try again.',
          );
        return;
      } finally {
        savingRef.current = false;
        if (mounted.current) setSaving(false);
      }
    }
    if (!mounted.current) return;
    finishedRef.current = true;
    onFocusLeave?.();
    void ref.current?.blur();
  };

  return (
    <TextField
      ref={ref}
      text={textState}
      placeholder={placeholder}
      autoFocus={autoFocus}
      axis={multiline ? 'vertical' : 'horizontal'}
      onFocusChange={(focused) => {
        if (focused) {
          finishedRef.current = false;
          // Done can retry a failed save even when the native field already lost focus.
          onFocusEnter?.(() => {
            void commit();
          });
          return;
        }
        void commit();
      }}
      modifiers={[...extraModifiers, ...(saving ? [disabled(true)] : [])]}
    />
  );
}
