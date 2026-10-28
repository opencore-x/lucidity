import * as React from 'react';
import {
  ActivityIndicator,
  Image as RNImage,
  Modal,
  Pressable,
  ScrollView as RNScrollView,
  StyleSheet,
  Switch,
  Text as RNText,
  TextInput,
  View,
  useWindowDimensions,
  type ImageStyle,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { contrastingLabel } from '@/lib/colorContrast';

import { interpret, type Axis, type Interpreted, type ModifierConfig } from './modifiers';
import { useNativeState, useObserved, type ObservableState } from './state';
import { SURFACES, type Surface } from './tokens';

export { useNativeState, type ObservableState };

/**
 * Android fallback rendering for `@expo/ui/swift-ui`.
 *
 * Metro points every `from '@expo/ui/swift-ui'` here when the platform is Android (see
 * `metro.config.js`), because that package's Android half is a different library with
 * different components — importing it there registers no `HStackView`, and the first screen
 * that renders one takes the app down with `Can't find ViewManager`.
 *
 * This is a FLOOR, not the port. A hand-written `.android.tsx` twin still wins, because Metro
 * resolves the platform extension before it ever asks about the import specifier, so a twinned
 * module never reaches this file. What the shim buys is that the untwinned ones render
 * something reasonable instead of killing the app, which is what makes the port incremental:
 * every screen works from the start and twins improve them one at a time, rather than nothing
 * working until all 58 are done.
 *
 * The look is Material, not a SwiftUI impression. A `List` is a tonal card, a `Section` is a
 * Material subheader, a `Button` ripples. Glass has no Android counterpart and renders as a
 * raised tonal surface. Deliberately approximate: this is the shape of the screen, and the
 * twin is where the detail goes.
 */

// ---------------------------------------------------------------------------
// shared plumbing
// ---------------------------------------------------------------------------

type Common = { modifiers?: ModifierConfig[]; children?: React.ReactNode };

function useSurface(): Surface {
  const { colorScheme } = useColorScheme();
  return SURFACES[colorScheme === 'light' ? 'light' : 'dark'];
}

/**
 * Fires an `onAppear(...)` modifier once per mount.
 *
 * Deliberately not in the deps: the modifier array is rebuilt inline on nearly every call site's
 * every render, so a new function identity arrives constantly and depending on it would fire the
 * handler on every frame instead of on appearance.
 */
function useOnAppear(handler: (() => void) | undefined) {
  const latest = React.useRef(handler);
  React.useEffect(() => {
    latest.current = handler;
  });
  React.useEffect(() => {
    latest.current?.();
  }, []);
}

/**
 * Wraps a rendered box in whatever its modifiers asked for beyond a style. Text styling is NOT
 * applied here — it has to reach the `<Text>` itself, and every text-bearing component pulls it
 * out of the same `Interpreted` object.
 */
function withBehaviour(node: React.ReactElement, i: Interpreted): React.ReactElement {
  if (!i.onTap) return node;
  return (
    <Pressable onPress={i.onTap} disabled={i.disabled}>
      {node}
    </Pressable>
  );
}

/**
 * Which way the enclosing stack runs, so `frame({ maxWidth: Infinity })` can be read as
 * "share this row" rather than "be as wide as the whole row". Default column: a bare RN
 * `View` is a column, and so is a screen root.
 */
const AxisContext = React.createContext<Axis>('column');

/**
 * `interpret`, with the enclosing stack's axis supplied.
 *
 * Every component needs this, not just the stacks: a `TextField` carrying
 * `frame({ maxWidth: Infinity })` inside an `HStack` is asking to fill the row, and reading it
 * against the default column axis makes it `alignSelf: 'stretch'` instead — which stretches the
 * height and leaves the field as narrow as its placeholder. That is exactly how the sign-in
 * fields came out 131px wide.
 */
function useInterpreted(modifiers?: ModifierConfig[] | null): Interpreted {
  return interpret(modifiers, React.useContext(AxisContext));
}

/**
 * Does any direct child demand the parent's main axis?
 *
 * SwiftUI grows a container to fit a child that asked for infinite width, so the idiom
 * `<Button><HStack modifiers={[frame({maxWidth: Infinity})]}>…` stretches the BUTTON — which is
 * exactly what `social-connections.tsx` relies on, and its comment says so. Flexbox has no such
 * propagation, so a container has to look for it.
 */
function childWantsMainAxis(children: React.ReactNode, axis: Axis): boolean {
  const key = axis === 'row' ? 'maxWidth' : 'maxHeight';
  return React.Children.toArray(children).some((child) => {
    if (!React.isValidElement(child)) return false;
    const mods = (child.props as { modifiers?: ModifierConfig[] }).modifiers;
    return !!mods?.some((m) => m?.$type === 'frame' && m[key] === Number.POSITIVE_INFINITY);
  });
}

/** SwiftUI stack alignments, in the axis each stack cares about. */
const H_ALIGN: Record<string, ViewStyle['alignItems']> = {
  top: 'flex-start',
  center: 'center',
  bottom: 'flex-end',
  firstTextBaseline: 'baseline',
  lastTextBaseline: 'baseline',
};
const V_ALIGN: Record<string, ViewStyle['alignItems']> = {
  leading: 'flex-start',
  center: 'center',
  trailing: 'flex-end',
};

// ---------------------------------------------------------------------------
// containers
// ---------------------------------------------------------------------------

export function Host({
  children,
  style,
  modifiers,
  pointerEvents,
}: Common & { style?: StyleProp<ViewStyle>; pointerEvents?: any; [k: string]: any }) {
  const i = useInterpreted(modifiers);
  return (
    <View style={[style, i.view]} pointerEvents={pointerEvents}>
      {children}
    </View>
  );
}

export function HStack({
  children,
  modifiers,
  spacing,
  alignment = 'center',
  ...rest
}: Common & { spacing?: number; alignment?: string; [k: string]: any }) {
  const outerAxis = React.useContext(AxisContext);
  const i = useInterpreted(modifiers);
  useOnAppear(i.onAppear);
  return withBehaviour(
    <View
      style={[
        { flexDirection: 'row', alignItems: H_ALIGN[alignment] ?? 'center' },
        shrinkIn(outerAxis),
        spacing != null && { gap: spacing },
        childWantsMainAxis(children, 'row') && GROWS,
        i.view,
      ]}
      {...rest}>
      <AxisContext.Provider value="row">
        <TextStyleProvider value={i.text}>{children}</TextStyleProvider>
      </AxisContext.Provider>
    </View>,
    i
  );
}

/** A container that inherited a child's demand for the main axis. */
const GROWS = { flexGrow: 1, flexShrink: 1, flexBasis: 0 } as const;

/**
 * SwiftUI wraps a Text inside an HStack rather than letting it run off the edge; React Native
 * does not, because `flexShrink` defaults to 0 here where the web defaults it to 1. So a
 * notification row whose summary is a sentence long drew that sentence straight through the
 * card and off the screen, with the tail simply missing.
 *
 * Only along a row. In a column `flexShrink` shrinks the text VERTICALLY, which clips the
 * second line of anything that wraps — the opposite bug, and a harder one to see.
 */
const SHRINKS = { flexShrink: 1 } as const;
function shrinkIn(axis: Axis) {
  return axis === 'row' ? SHRINKS : null;
}

export function VStack({
  children,
  modifiers,
  spacing,
  alignment = 'center',
  ...rest
}: Common & { spacing?: number; alignment?: string; [k: string]: any }) {
  const outerAxis = React.useContext(AxisContext);
  const i = useInterpreted(modifiers);
  useOnAppear(i.onAppear);
  return withBehaviour(
    <View
      style={[
        { flexDirection: 'column', alignItems: V_ALIGN[alignment] ?? 'center' },
        shrinkIn(outerAxis),
        spacing != null && { gap: spacing },
        i.view,
      ]}
      {...rest}>
      <AxisContext.Provider value="column">
        <TextStyleProvider value={i.text}>{children}</TextStyleProvider>
      </AxisContext.Provider>
    </View>,
    i
  );
}

/** SwiftUI ZStack alignments, as the flexbox pair that positions a child inside the stack. */
const Z_ALIGN: Record<string, { justifyContent: ViewStyle['justifyContent']; alignItems: ViewStyle['alignItems'] }> = {
  center: { justifyContent: 'center', alignItems: 'center' },
  top: { justifyContent: 'flex-start', alignItems: 'center' },
  bottom: { justifyContent: 'flex-end', alignItems: 'center' },
  leading: { justifyContent: 'center', alignItems: 'flex-start' },
  trailing: { justifyContent: 'center', alignItems: 'flex-end' },
  topLeading: { justifyContent: 'flex-start', alignItems: 'flex-start' },
  topTrailing: { justifyContent: 'flex-start', alignItems: 'flex-end' },
  bottomLeading: { justifyContent: 'flex-end', alignItems: 'flex-start' },
  bottomTrailing: { justifyContent: 'flex-end', alignItems: 'flex-end' },
};

/**
 * Children stacked on top of each other.
 *
 * There are two shapes of ZStack in this app and they need opposite treatments, which is what
 * the `sized` branch is for.
 *
 * A ZStack carrying its own fill frame is a LAYOUT CONTAINER — `today.tsx` puts a List and a
 * floating composer in one. It already has a size, so every child is laid out inside it and
 * stretched across, which is the only way the List gets any height at all: leaving it in flow
 * under `alignItems: 'center'` collapsed it to nothing and the screen came up blank with the
 * data sitting right there in the cache.
 *
 * A ZStack with no frame is a BADGE HOLDER — a dot over an avatar. It has to take its size from
 * a child, so the first one stays in flow to provide it and the rest are overlaid.
 */
export function ZStack({
  children,
  modifiers,
  alignment = 'center',
  ...rest
}: Common & { alignment?: string; [k: string]: any }) {
  const i = useInterpreted(modifiers);
  useOnAppear(i.onAppear);
  const kids = React.Children.toArray(children);
  const align = Z_ALIGN[alignment] ?? Z_ALIGN.center;
  const sized = i.wantsFlex != null || i.view.height != null || i.view.flexGrow != null;

  if (sized) {
    return withBehaviour(
      <View style={[{ position: 'relative' }, align, i.view]} {...rest}>
        {kids.map((child, index) => (
          <View
            key={index}
            style={[StyleSheet.absoluteFill, align, { alignItems: 'stretch' }]}
            pointerEvents="box-none">
            {child}
          </View>
        ))}
      </View>,
      i
    );
  }

  return withBehaviour(
    <View style={[{ position: 'relative' }, align, i.view]} {...rest}>
      {kids.map((child, index) =>
        index === 0 ? (
          <React.Fragment key={index}>{child}</React.Fragment>
        ) : (
          <View key={index} style={[StyleSheet.absoluteFill, align]} pointerEvents="box-none">
            {child}
          </View>
        )
      )}
    </View>,
    i
  );
}

export function Group({ children, modifiers }: Common) {
  const i = useInterpreted(modifiers);
  if (!modifiers?.length) return <>{children}</>;
  return <View style={i.view}>{children}</View>;
}

export const LazyHStack = HStack;
export const LazyVStack = VStack;
export const GlassEffectContainer = Group;
export const Form = Group;
export const Namespace = Group;

export function Spacer({ minLength, modifiers }: Common & { minLength?: number }) {
  const i = useInterpreted(modifiers);
  return <View style={[{ flexGrow: 1, flexShrink: 0 }, minLength != null && { minWidth: minLength, minHeight: minLength }, i.view]} />;
}

export function Divider({ modifiers }: Common) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: s.separator, alignSelf: 'stretch' }, i.view]} />;
}

export function ScrollView({
  children,
  modifiers,
  axes = 'vertical',
  showsIndicators = true,
}: Common & { axes?: 'vertical' | 'horizontal' | 'both'; showsIndicators?: boolean }) {
  const i = useInterpreted(modifiers);
  return (
    <RNScrollView
      horizontal={axes === 'horizontal'}
      showsVerticalScrollIndicator={i.scrollIndicators ?? showsIndicators}
      showsHorizontalScrollIndicator={i.scrollIndicators ?? showsIndicators}
      keyboardDismissMode={i.keyboardDismissMode}
      style={i.view}>
      {children}
    </RNScrollView>
  );
}

// ---------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------

/**
 * SwiftUI's font and colour modifiers cascade to every descendant; RN's do not.
 *
 * Without this, `<VStack modifiers={[foregroundStyle('#fff')]}><Text>hi</Text></VStack>` draws
 * black text, because RN `Text` with no colour is flat black rather than the adaptive label
 * colour — the trap already recorded in CLAUDE.md, and it shows up here for every screen that
 * sets a colour on a container instead of on the words.
 */
const TextStyleContext = React.createContext<Record<string, any>>({});

function TextStyleProvider({ value, children }: { value: Record<string, any>; children: React.ReactNode }) {
  const inherited = React.useContext(TextStyleContext);
  const merged = React.useMemo(
    () => (Object.keys(value).length ? { ...inherited, ...value } : inherited),
    [inherited, value]
  );
  return <TextStyleContext.Provider value={merged}>{children}</TextStyleContext.Provider>;
}

export function Text({
  children,
  modifiers,
  date,
  dateStyle,
  ...rest
}: Common & { date?: Date; dateStyle?: string; [k: string]: any }) {
  const s = useSurface();
  const inherited = React.useContext(TextStyleContext);
  const axis = React.useContext(AxisContext);
  const i = useInterpreted(modifiers);
  const body = date ? formatDate(date, dateStyle) : children;
  if (body === undefined || body === null) return null;
  return (
    <RNText
      style={[{ color: s.foreground, fontSize: 17 }, shrinkIn(axis), inherited, i.text, i.view as TextStyle]}
      numberOfLines={i.numberOfLines || undefined}
      ellipsizeMode={i.ellipsizeMode}
      adjustsFontSizeToFit={i.adjustsFontSizeToFit}
      onPress={i.onTap}
      {...rest}>
      {body}
    </RNText>
  );
}

function formatDate(date: Date, style?: string) {
  if (style === 'time') return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return date.toLocaleDateString();
}

export function Label({ title, systemImage, modifiers, children }: Common & { title?: string; systemImage?: string }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, i.view]}>
      {systemImage ? <SymbolIcon name={systemImage} size={i.text.fontSize ?? 17} color={(i.text.color as string) ?? s.foreground} /> : null}
      {title ? <Text modifiers={modifiers}>{title}</Text> : children}
    </View>
  );
}

export function LabeledContent({ label, children, modifiers }: Common & { label?: string }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, i.view]}>
      <RNText style={{ color: s.foreground, fontSize: 17 }}>{label}</RNText>
      <View style={{ flexShrink: 1 }}>{children}</View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// images and icons
// ---------------------------------------------------------------------------

/**
 * Through `SfIcon`, not through `iconForLenient` directly, or the shim loses the handful of
 * symbols that have to be drawn SOLID. lucide's `Circle` is a stroke, and `circle.fill` at 9pt
 * is the project's colour on the Projects list and the task's state everywhere else — as a ring
 * that thin the colour barely reaches the screen, so the dot reads as empty rather than as a
 * colour you cannot quite name. `SfIcon` is where that list lives.
 */
function SymbolIcon({ name, size, color }: { name: string; size: number; color: string }) {
  return <SfIcon name={name} size={size} color={color} />;
}

export function Image({
  systemName,
  assetName,
  uiImage,
  size,
  color,
  onPress,
  modifiers,
}: Common & { systemName?: string; assetName?: string; uiImage?: string; size?: number; color?: string; onPress?: () => void }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  const tint = color ?? (i.text.color as string) ?? s.foreground;
  const px = size ?? (i.text.fontSize as number) ?? (i.view.width as number) ?? 24;

  let node: React.ReactElement;
  if (systemName) {
    node = <SymbolIcon name={systemName} size={px} color={tint} />;
  } else if (uiImage || assetName) {
    node = (
      <RNImage
        source={{ uri: uiImage ?? assetName! }}
        style={[{ width: px, height: px }, i.view as ImageStyle, i.contentMode ? ({ resizeMode: i.contentMode === 'fill' ? 'cover' : 'contain' } as ImageStyle) : null]}
      />
    );
  } else {
    node = <View style={[{ width: px, height: px }, i.view]} />;
  }
  const press = onPress ?? i.onTap;
  if (!press) return node;
  return (
    <Pressable onPress={press} hitSlop={8}>
      {node}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// controls
// ---------------------------------------------------------------------------

export function Button({
  children,
  label,
  systemImage,
  onPress,
  role,
  modifiers,
}: Common & { label?: string; systemImage?: string; onPress?: () => void; role?: string }) {
  const s = useSurface();
  const axis = React.useContext(AxisContext);
  const i = interpret(modifiers, axis);
  const plain = i.buttonStyle === 'plain' || i.buttonStyle === 'borderless';
  const filled = i.buttonStyle === 'borderedProminent' || i.buttonStyle === 'glassProminent';
  const tint = role === 'destructive' ? '#FF453A' : (i.tint ?? s.accent);
  const contentColor = (i.text.color as string) ?? (filled ? contrastingLabel(tint, s.background) : tint);

  const content = (
    <>
      {systemImage ? (
        <SymbolIcon name={systemImage} size={(i.text.fontSize as number) ?? 17} color={contentColor} />
      ) : null}
      {label ? (
        <RNText style={[{ color: contentColor, fontSize: 17 }, i.text]}>{label}</RNText>
      ) : null}
      {children}
    </>
  );

  // A label that asked for infinite width is how SwiftUI is told to stretch the button, and
  // it is the only way three glass buttons come out equal width. Nothing about the button's
  // own modifiers says so, so it has to be read off the label.
  const stretch = childWantsMainAxis(children, 'row');
  const big = i.controlSize === 'large' || i.controlSize === 'extraLarge';

  return (
    <Pressable
      onPress={onPress ?? i.onTap}
      disabled={i.disabled}
      accessible
      accessibilityRole="button"
      accessibilityLabel={label ?? textIn(children)}
      android_ripple={{ color: '#FFFFFF1A' }}
      style={[
        { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
        // A `plain` button is a bare row: SwiftUI draws no chrome and neither should this, or
        // every list row on a shimmed screen grows a pill around it.
        !plain && {
          alignSelf: stretch ? 'auto' : 'flex-start',
          paddingHorizontal: 16,
          paddingVertical: big ? 15 : 10,
          borderRadius: 100,
          backgroundColor: filled ? tint : (i.glass ? s.cardRaised : s.card),
        },
        stretch && (axis === 'row' ? GROWS : { alignSelf: 'stretch' }),
        i.view,
      ]}>
      <AxisContext.Provider value="row">
        <TextStyleProvider value={{ ...i.text, ...(filled ? { color: contentColor } : {}) }}>{content}</TextStyleProvider>
      </AxisContext.Provider>
    </Pressable>
  );
}

/** First string anywhere in a subtree, for an accessibility label when there is no `label`. */
function textIn(node: React.ReactNode, depth = 0): string | undefined {
  if (typeof node === 'string') return node;
  if (depth > 4) return undefined;
  for (const child of React.Children.toArray(node)) {
    if (typeof child === 'string') return child;
    if (React.isValidElement(child)) {
      const p = child.props as { children?: React.ReactNode; label?: string; systemName?: string };
      if (typeof p.label === 'string') return p.label;
      const found = textIn(p.children, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

export function Toggle({
  isOn,
  onIsOnChange,
  label,
  systemImage,
  children,
  modifiers,
}: Common & { isOn?: boolean; onIsOnChange?: (v: boolean) => void; label?: string; systemImage?: string }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 }, i.view]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
        {systemImage ? <SymbolIcon name={systemImage} size={19} color={s.foreground} /> : null}
        {label ? <RNText style={[{ color: s.foreground, fontSize: 17 }, i.text]}>{label}</RNText> : children}
      </View>
      <Switch
        value={!!isOn}
        onValueChange={onIsOnChange}
        disabled={i.disabled}
        trackColor={{ true: i.tint ?? s.accent, false: s.outline }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

export const SyncToggle = Toggle;

function useFieldText(text: ObservableState<string> | undefined, defaultValue?: string) {
  const observed = useObserved(text);
  const [own, setOwn] = React.useState(defaultValue ?? '');
  const value = text ? (observed ?? '') : own;
  const setValue = React.useCallback(
    (next: string) => {
      if (text) text.set(next);
      else setOwn(next);
    },
    [text]
  );
  return [value, setValue] as const;
}

/**
 * The iOS `TextFieldRef`, which callers hold to drive the field imperatively.
 *
 * Async on iOS because each call crosses into SwiftUI; here everything is synchronous and the
 * promises resolve immediately, which keeps `await ref.current?.focus()` working unchanged.
 */
export type ShimTextFieldRef = {
  setText: (next: string) => Promise<void>;
  clear: () => Promise<void>;
  focus: () => Promise<void>;
  blur: () => Promise<void>;
  setSelection: (start: number, end: number) => Promise<void>;
};

function Field({
  secure,
  text,
  placeholder,
  defaultValue,
  onChangeText,
  onTextChange,
  onFocusChange,
  multiline,
  // SwiftUI spells "this field grows" as an axis rather than a boolean.
  axis,
  autoFocus,
  maxLength,
  modifiers,
  ref,
}: Common & {
  secure?: boolean;
  text?: ObservableState<string>;
  placeholder?: string;
  defaultValue?: string;
  onChangeText?: (v: string) => void;
  onTextChange?: (v: string) => void;
  onFocusChange?: (focused: boolean) => void;
  multiline?: boolean;
  axis?: 'horizontal' | 'vertical';
  autoFocus?: boolean;
  maxLength?: number;
  ref?: React.Ref<ShimTextFieldRef>;
}) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  const [value, setValue] = useFieldText(text, defaultValue);
  const input = React.useRef<TextInput>(null);
  // SwiftUI's default `textFieldStyle` is `.automatic`, which draws NO chrome — the box only
  // arrives with `.roundedBorder`. Drawing one by default put a second rounded box inside the
  // sign-in sheet's own field background.
  const rounded = i.textFieldStyle === 'roundedBorder';

  // Callers hold this to focus, clear or seed the field. Without it `ref.current` is null and
  // every imperative call is a silent no-op — and under React 19 a plain function component
  // receives `ref` as an ordinary prop, so nothing warns.
  React.useImperativeHandle(
    ref,
    () => ({
      setText: async (next: string) => setValue(next),
      clear: async () => setValue(''),
      focus: async () => input.current?.focus(),
      blur: async () => input.current?.blur(),
      setSelection: async (start: number, end: number) =>
        input.current?.setSelection?.(start, end),
    }),
    [setValue]
  );

  return (
    <TextInput
      ref={input}
      value={value}
      onChangeText={(v) => {
        setValue(v);
        onChangeText?.(v);
        onTextChange?.(v);
      }}
      // Load-bearing, not decoration: `EditableField` commits its edit from
      // `onFocusChange(false)` and nothing else, so a field without this takes typing all day
      // and saves none of it.
      onFocus={() => onFocusChange?.(true)}
      onBlur={() => onFocusChange?.(false)}
      onSubmitEditing={i.onSubmit}
      placeholder={placeholder}
      placeholderTextColor={s.muted}
      secureTextEntry={secure}
      multiline={multiline ?? axis === 'vertical'}
      // Android centres multiline text vertically; SwiftUI starts it at the top.
      textAlignVertical={multiline ?? axis === 'vertical' ? 'top' : undefined}
      autoFocus={autoFocus}
      maxLength={maxLength}
      editable={!i.disabled}
      keyboardType={i.keyboardType as any}
      textContentType={i.textContentType as any}
      autoCapitalize={i.autocapitalize}
      autoCorrect={i.autocorrect}
      // Android draws an EditText underline of its own, which SwiftUI has no equivalent for and
      // which turns up under every field in the app.
      underlineColorAndroid="transparent"
      selectionColor={s.accent}
      returnKeyType={
        i.submitLabel === 'done' ? 'done' : i.submitLabel === 'search' ? 'search' : undefined
      }
      style={[
        { color: s.foreground, fontSize: 17, paddingVertical: 10 },
        rounded && {
          paddingHorizontal: 14,
          borderRadius: 12,
          backgroundColor: s.card,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: s.outline,
        },
        i.text,
        i.view as TextStyle,
      ]}
    />
  );
}

export function TextField(props: React.ComponentProps<typeof Field>) {
  return <Field {...props} />;
}
export function SecureField(props: React.ComponentProps<typeof Field>) {
  return <Field {...props} secure />;
}

export function ProgressView({ value, children, modifiers }: Common & { value?: number | null }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  if (value == null) {
    return <ActivityIndicator color={i.tint ?? s.accent} style={i.view} />;
  }
  return (
    <View style={[{ height: 4, borderRadius: 2, backgroundColor: s.outline, overflow: 'hidden' }, i.view]}>
      <View style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, height: '100%', backgroundColor: i.tint ?? s.accent }} />
      {children}
    </View>
  );
}

export function Slider({ value = 0, min = 0, max = 1, onValueChange, modifiers }: Common & { value?: number; min?: number; max?: number; onValueChange?: (v: number) => void }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <View style={[{ height: 32, justifyContent: 'center' }, i.view]}>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: s.outline }}>
        <View style={{ width: `${pct}%`, height: '100%', borderRadius: 2, backgroundColor: i.tint ?? s.accent }} />
      </View>
    </View>
  );
}

export function ContentUnavailableView({ title, systemImage, description, modifiers }: Common & { title?: string; systemImage?: string; description?: string }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32 }, i.view]}>
      {systemImage ? <SymbolIcon name={systemImage} size={44} color={s.muted} /> : null}
      {title ? <RNText style={{ color: s.foreground, fontSize: 19, fontWeight: '600', textAlign: 'center' }}>{title}</RNText> : null}
      {description ? <RNText style={{ color: s.muted, fontSize: 15, textAlign: 'center' }}>{description}</RNText> : null}
    </View>
  );
}

export function ColorPicker({ selection, label, onSelectionChange, modifiers }: Common & { selection: string | null; label?: string; onSelectionChange?: (v: string) => void }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }, i.view]}>
      <RNText style={{ color: s.foreground, fontSize: 17 }}>{label}</RNText>
      <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: selection ?? s.outline, borderWidth: StyleSheet.hairlineWidth, borderColor: s.outline }} />
    </View>
  );
}

export function DatePicker({ title, selection, onDateChange, children, modifiers }: Common & { title?: string; selection?: Date; onDateChange?: (d: Date) => void }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: 12 }, i.view]}>
      {title ? <RNText style={{ color: s.foreground, fontSize: 17 }}>{title}</RNText> : children}
      <RNText style={{ color: s.muted, fontSize: 16 }}>{selection ? selection.toLocaleDateString() : '—'}</RNText>
    </View>
  );
}

export function Stepper({ label, children, modifiers }: Common & { label?: string }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, i.view]}>
      <RNText style={{ color: s.foreground, fontSize: 17 }}>{label}</RNText>
      {children}
    </View>
  );
}

export function ControlGroup({ children, label, modifiers }: Common & { label?: string | React.ReactNode }) {
  const i = useInterpreted(modifiers);
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, i.view]}>{children}</View>;
}

export function Grid({ children, modifiers, horizontalSpacing, verticalSpacing }: Common & { horizontalSpacing?: number; verticalSpacing?: number }) {
  const i = useInterpreted(modifiers);
  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', columnGap: horizontalSpacing ?? 8, rowGap: verticalSpacing ?? 8 }, i.view]}>
      {children}
    </View>
  );
}

export function Gauge({ children, modifiers }: Common) {
  const i = useInterpreted(modifiers);
  return <View style={i.view}>{children}</View>;
}

export function Chart({ children, modifiers }: Common) {
  const i = useInterpreted(modifiers);
  return <View style={i.view}>{children}</View>;
}

export function ShareLink({ children, modifiers }: Common) {
  const i = useInterpreted(modifiers);
  return <View style={i.view}>{children}</View>;
}

export function Link({ children, modifiers }: Common) {
  const i = useInterpreted(modifiers);
  return <View style={i.view}>{children}</View>;
}

export function AccessoryWidgetBackground() {
  return null;
}

export function Mask({ children }: Common) {
  return <>{children}</>;
}
export function Overlay({ children }: Common) {
  return <>{children}</>;
}
export function RNHostView({ children }: { children: React.ReactElement; matchContents?: boolean }) {
  return <>{children}</>;
}

// ---------------------------------------------------------------------------
// pickers
// ---------------------------------------------------------------------------

/** Tagged options render as a menu or segmented control, matching the requested style. */
export function Picker({ selection, onSelectionChange, children, label, modifiers }: Common & { selection?: any; onSelectionChange?: (v: any) => void; label?: string | React.ReactNode }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  const options = React.Children.toArray(children).filter(React.isValidElement) as React.ReactElement<any>[];
  const [open, setOpen] = React.useState(false);
  const valueOf = (child: React.ReactElement<any>, index: number) =>
    (child.props.modifiers as ModifierConfig[] | undefined)?.find((m) => m?.$type === 'tag')?.tag ?? index;
  if (i.pickerStyle === 'menu') {
    const selected = options.find((child, index) => valueOf(child, index) === selection);
    const selectedLabel = selected ? labelOf(selected) : 'Choose';
    return (
      <View style={i.view}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={typeof label === 'string' ? `${label}: ${selectedLabel}` : String(selectedLabel)}
          accessibilityState={{ disabled: i.disabled, expanded: open }}
          disabled={i.disabled}
          onPress={() => setOpen(true)}
          style={{ minHeight: 48, justifyContent: 'center', paddingVertical: 10 }}>
          {label && !i.labelsHidden ? <RNText style={{ color: s.muted, fontSize: 13 }}>{label}</RNText> : null}
          <RNText style={{ color: s.foreground, fontSize: 17 }}>{selectedLabel}</RNText>
        </Pressable>
        <ActionSheet open={open && !i.disabled} onClose={() => setOpen(false)} actions={options.map((child, index) => ({
          key: String(valueOf(child, index)),
          label: String(labelOf(child)),
          systemImage: valueOf(child, index) === selection ? 'checkmark' : undefined,
          onPress: () => { if (!i.disabled) onSelectionChange?.(valueOf(child, index)); },
        }))} />
      </View>
    );
  }

  return (
    <View style={[{ gap: 6 }, i.view]}>
      {typeof label === 'string' && !i.labelsHidden ? (
        <RNText style={{ color: s.muted, fontSize: 13 }}>{label}</RNText>
      ) : null}
      <View style={{ flexDirection: 'row', backgroundColor: s.card, borderRadius: 100, padding: 3 }}>
        {options.map((child, index) => {
          const tagMod = (child.props.modifiers as ModifierConfig[] | undefined)?.find((m) => m?.$type === 'tag');
          const value = tagMod?.tag ?? index;
          const active = value === selection;
          return (
            <Pressable
              key={String(value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active, disabled: i.disabled }}
              disabled={i.disabled}
              onPress={() => { if (!i.disabled) onSelectionChange?.(value); }}
              android_ripple={{ color: '#FFFFFF1A', borderless: false }}
              style={{
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                paddingVertical: 8,
                borderRadius: 100,
                // Tonal rather than accent-filled. The accent is black on the light scheme, and
                // a hardcoded near-black label on it was black on black — invisible on every
                // shim-rendered segmented control in the app.
                backgroundColor: active ? (i.tint ?? s.cardRaised) : 'transparent',
              }}>
              <RNText
                numberOfLines={1}
                style={{ color: s.foreground, fontSize: 14, fontWeight: active ? '700' : '600' }}>
                {labelOf(child)}
              </RNText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A Picker option's caption: `<Text>` children, or an `Image`'s symbol name as a last resort. */
function labelOf(child: React.ReactElement<any>): React.ReactNode {
  const kids = child.props?.children;
  if (typeof kids === 'string' || typeof kids === 'number') return kids;
  if (child.props?.label) return child.props.label;
  if (child.props?.systemName) return '';
  return React.Children.toArray(kids).find((k) => typeof k === 'string') ?? '';
}

// ---------------------------------------------------------------------------
// lists
// ---------------------------------------------------------------------------

const ListStyleContext = React.createContext<string>('insetGrouped');

/**
 * A grouped list.
 *
 * `insetGrouped` (31 of the app's 31 `listStyle` calls) becomes a Material tonal card per
 * section with hairline separators between rows. Rows are the children as written; SwiftUI
 * gives each one the row treatment implicitly and so does this, by wrapping every direct child
 * of a Section rather than asking call sites to change.
 */
export function List({ children, modifiers, scrollEnabled = true }: Common & { scrollEnabled?: boolean; [k: string]: any }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  const style = i.listStyle ?? 'insetGrouped';
  const body = <ListStyleContext.Provider value={style}>{children}</ListStyleContext.Provider>;

  if (!scrollEnabled) {
    return <View style={[{ backgroundColor: s.background }, i.view]}>{body}</View>;
  }
  // No `refreshControl`, and that is a deliberate loss rather than an oversight.
  //
  // On Android a ScrollView carrying one is not the view that gets the style: React Native
  // wraps it in an `AndroidSwipeRefreshLayout` and splits the style in two (`ScrollView.js`,
  // the `Platform.OS === 'android'` branch), sending every layout prop to the wrapper and the
  // rest to the scroll view. The scroll view inside then measures ZERO however it is asked to
  // fill — `flex: 1`, an absolutely positioned wrapper, a definite height, all of it — so the
  // Tasks and Team screens rendered every row they should and drew none of them. Today only
  // escaped because its List sits in a ZStack, which hands it a frame outright.
  //
  // So pull-to-refresh is something a hand-written twin adds back, with a FlatList that owns
  // its own refresh control. Losing it costs little here: React Query refetches on focus and
  // on mount, so the data is not stale, and every list screen renders instead of one in three
  // coming up blank with the rows sitting in the cache.
  //
  // Worth keeping the diagnosis: the accessibility tree says "no children" for a view that
  // never rendered AND for one that rendered at zero height. Colouring the shim apart — the
  // wrapper purple, the scroll view green — showed a screen of solid purple in one shot.
  //
  // Retried on 2026-09-08 and it is still dead, in FIVE arrangements: the absolutely positioned
  // wrapper above; `flex: 1` on both; an explicit measured height from the wrapper's `onLayout`;
  // the ScrollView as the Host's only child with `flex: 1`; and the same with no `style` prop at
  // all. Colouring `contentContainerStyle` orange showed nothing either, so it is the whole
  // subtree and not just the scroll view's frame. Tried on a pushed screen and on a tab scene,
  // same result, so the screen container is not it.
  //
  // What is new and worth knowing before anyone tries a sixth: a RefreshControl DOES work in
  // this app on Android. `app/(tabs)/(dashboard)/index.tsx` has one and the Dashboard renders
  // fine. So this is not a blanket platform limit, it is something about where the shim's
  // ScrollView sits — which means the fix, when someone finds it, is likely one line and not a
  // rewrite. Start by diffing the two trees rather than by trying more styles.
  return (
    <View style={[{ flex: 1 }, i.view]}>
      <RNScrollView
        style={[StyleSheet.absoluteFill, { backgroundColor: s.background }]}
        contentContainerStyle={{ paddingVertical: 12 }}
        keyboardDismissMode={i.keyboardDismissMode}>
        {body}
      </RNScrollView>
    </View>
  );
}

List.ForEach = function ListForEach({ children }: Common) {
  return <>{children}</>;
};

/**
 * A Section's rows, flattened through fragments.
 *
 * `React.Children.toArray` flattens arrays but treats a fragment as ONE child, and both of the
 * ways this app produces a run of rows go through a fragment: `List.ForEach`, which renders
 * one, and a plain `<>...</>` around a conditional group. So a `ForEach` of forty tasks arrived
 * as a single child and got a single padded cell with no separators, while the `.map` branch
 * beside it on the same screen got forty proper cells. Two layouts on one screen depending on
 * which branch ran, which reads as a styling bug rather than a flattening one.
 */
function sectionRows(children: React.ReactNode, depth = 0): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  for (const child of React.Children.toArray(children)) {
    if (!child) continue;
    const isGroup =
      React.isValidElement(child) &&
      (child.type === React.Fragment || child.type === List.ForEach || child.type === Group);
    if (isGroup && depth < 4) {
      out.push(...sectionRows((child.props as { children?: React.ReactNode }).children, depth + 1));
    } else {
      out.push(child);
    }
  }
  return out;
}

export function Section({ title, header, footer, children, modifiers }: Common & { title?: string; header?: React.ReactNode; footer?: React.ReactNode }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  const style = React.useContext(ListStyleContext);
  const grouped = style === 'insetGrouped' || style === 'grouped' || style === 'automatic';
  const rows = sectionRows(children);
  const hidesSeparator = (row: React.ReactNode) =>
    React.isValidElement<Common>(row) &&
    interpret(row.props.modifiers ?? []).rowSeparatorHidden;

  return (
    <View style={[{ marginTop: i.sectionTopMargin ?? 18 }, i.view]}>
      {title ? (
        // Sentence case, not uppercase. A Material 3 list subheader is `labelLarge` as written,
        // and it happens to be what the iOS screen shows too — `Personal`, not `PERSONAL`. The
        // uppercase here was a Material 2 habit.
        <RNText style={{ color: s.muted, fontSize: 14, fontWeight: '600', marginLeft: grouped ? 32 : 16, marginBottom: 6 }}>
          {title}
        </RNText>
      ) : null}
      {header && !title ? <View style={{ marginHorizontal: 16, marginBottom: 6 }}>{header}</View> : null}
      <View
        style={
          grouped
            ? { marginHorizontal: 16, borderRadius: 16, overflow: 'hidden' }
            : undefined
        }>
        {rows.map((row, index) => {
          const rowStyle = interpret(React.isValidElement<Common>(row) ? row.props.modifiers : []);
          const insets = { ...i.rowInsets, ...rowStyle.rowInsets };
          return (
            <View key={index} style={{ backgroundColor: rowStyle.rowBackground ?? i.rowBackground ?? (grouped ? s.card : 'transparent') }}>
              {index > 0 && grouped && !i.rowSeparatorHidden && !hidesSeparator(row) && !hidesSeparator(rows[index - 1]) ? (
                <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: s.separator, marginLeft: 16 }} />
              ) : null}
              <View style={{
                paddingLeft: insets.leading ?? 16,
                paddingRight: insets.trailing ?? 16,
                paddingTop: insets.top ?? (grouped ? 12 : 8),
                paddingBottom: insets.bottom ?? (grouped ? 12 : 8),
                minHeight: grouped ? 48 : undefined,
                justifyContent: 'center',
              }}>
                {row}
              </View>
            </View>
          );
        })}
      </View>
      {/* A footer is a caption, and it has to say so here. On iOS the List gives it that
          style for free, so no call site sets a font — which came out as full-size body text
          in the middle of the screen, reading as content rather than as the note under a
          section. */}
      {footer ? (
        <View style={{ marginHorizontal: 32, marginTop: 6 }}>
          <TextStyleProvider value={{ fontSize: 13, color: s.muted }}>{footer}</TextStyleProvider>
        </View>
      ) : null}
    </View>
  );
}

/** Android exposes the same actions through a visible menu beside the row. */
export function SwipeActions({ children }: Common) {
  const s = useSurface();
  const [open, setOpen] = React.useState(false);
  const kids = React.Children.toArray(children);
  const isActions = (child: React.ReactNode) => React.isValidElement(child) && child.type === SwipeActionsGroup;
  const actions = kids.filter(isActions).flatMap((child) => flattenMenu((child as React.ReactElement<Common>).props.children));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ flex: 1 }}>{kids.filter((child) => !isActions(child))}</View>
      {actions.length > 0 ? <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Row actions"
          onPress={() => setOpen(true)}
          style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
          <SymbolIcon name="ellipsis" size={22} color={s.foreground} />
        </Pressable>
        <ActionSheet open={open} onClose={() => setOpen(false)} actions={actions} />
      </> : null}
    </View>
  );
}
function SwipeActionsGroup(_: Common & { edge?: string; allowsFullSwipe?: boolean }) {
  return null;
}
SwipeActions.Actions = SwipeActionsGroup;

// ---------------------------------------------------------------------------
// menus and sheets
// ---------------------------------------------------------------------------

/**
 * A dropdown, built from the `Button` children the way UIKit builds one from a `UIMenu`.
 *
 * The trigger is the `label` when it is a string, or the label slot's element. Tapping opens a
 * Material-ish sheet of the actions; picking one fires that Button's `onPress`. Nested `Menu`
 * children are flattened one level, which is how the app spells a submenu.
 */
export function Menu({ label, systemImage, children, modifiers }: Common & { label?: string | React.ReactNode; systemImage?: string }) {
  const s = useSurface();
  const i = useInterpreted(modifiers);
  const [open, setOpen] = React.useState(false);
  const actions = React.useMemo(() => flattenMenu(children), [children]);

  const trigger =
    typeof label === 'string' || label == null ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {systemImage ? <SymbolIcon name={systemImage} size={19} color={(i.text.color as string) ?? s.foreground} /> : null}
        {label ? <RNText style={[{ color: s.foreground, fontSize: 17 }, i.text]}>{label}</RNText> : null}
      </View>
    ) : (
      label
    );

  return (
    <>
      <Pressable onPress={() => setOpen(true)} disabled={i.disabled} accessibilityRole="button" style={i.view}>
        {trigger}
      </Pressable>
      <ActionSheet open={open && !i.disabled} onClose={() => setOpen(false)} actions={actions} />
    </>
  );
}

type MenuAction = { key: string; label: string; systemImage?: string; destructive?: boolean; disabled?: boolean; onPress?: () => void };

function flattenMenu(children: React.ReactNode, depth = 0): MenuAction[] {
  const out: MenuAction[] = [];
  React.Children.forEach(children, (child, index) => {
    if (!React.isValidElement(child)) return;
    const p = child.props as any;
    if (child.type === Menu && depth < 2) {
      out.push(...flattenMenu(p.children, depth + 1));
      return;
    }
    const text = p.label ?? labelOf(child as React.ReactElement<any>);
    if (typeof text !== 'string' || !text) return;
    out.push({
      key: `${depth}-${index}-${text}`,
      label: text,
      systemImage: p.systemImage,
      destructive: p.role === 'destructive',
      disabled: interpret(p.modifiers).disabled,
      onPress: p.onPress,
    });
  });
  return out;
}

function ActionSheet({ open, onClose, actions }: { open: boolean; onClose: () => void; actions: MenuAction[] }) {
  const s = useSurface();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: '#00000088', justifyContent: 'flex-end' }} onPress={onClose}>
        <View style={{ maxHeight: '80%', backgroundColor: s.cardRaised, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10, paddingBottom: 28 }}>
          <View style={{ alignSelf: 'center', width: 32, height: 4, borderRadius: 2, backgroundColor: s.outline, marginBottom: 8 }} />
          <RNScrollView keyboardShouldPersistTaps="handled">
            {actions.map((a) => (
              <Pressable
                key={a.key}
                accessibilityRole="button"
                accessibilityState={{ disabled: !!a.disabled }}
                disabled={a.disabled}
                android_ripple={{ color: '#FFFFFF1A' }}
                onPress={() => {
                  if (a.disabled) return;
                  onClose();
                  a.onPress?.();
                }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 22, paddingVertical: 15, opacity: a.disabled ? 0.4 : 1 }}>
                {a.systemImage ? <SymbolIcon name={a.systemImage} size={20} color={a.destructive ? '#FF453A' : s.foreground} /> : null}
                <RNText style={{ flex: 1, color: a.destructive ? '#FF453A' : s.foreground, fontSize: 16 }}>{a.label}</RNText>
              </Pressable>
            ))}
          </RNScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

function ContextMenuRoot({ children }: Common) {
  const [open, setOpen] = React.useState(false);
  const kids = React.Children.toArray(children).filter(React.isValidElement) as React.ReactElement<any>[];
  const trigger = kids.find((k) => k.type === ContextMenuTrigger);
  const items = kids.find((k) => k.type === ContextMenuItems);
  const actions = React.useMemo(() => flattenMenu(items?.props?.children), [items]);
  return (
    <>
      <Pressable onLongPress={() => setOpen(true)} delayLongPress={300}>
        {trigger?.props?.children}
      </Pressable>
      <ActionSheet open={open} onClose={() => setOpen(false)} actions={actions} />
    </>
  );
}
function ContextMenuItems({ children }: Common) {
  return <>{children}</>;
}
function ContextMenuTrigger({ children }: Common) {
  return <>{children}</>;
}
function ContextMenuPreview() {
  return null;
}
ContextMenuRoot.Items = ContextMenuItems;
ContextMenuRoot.Trigger = ContextMenuTrigger;
ContextMenuRoot.Preview = ContextMenuPreview;
export const ContextMenu = ContextMenuRoot;
export const Items = ContextMenuItems;
export const Trigger = ContextMenuTrigger;
export const Preview = ContextMenuPreview;

export function BottomSheet({ isPresented, onIsPresentedChange, onDismiss, children }: Common & { isPresented: boolean; onIsPresentedChange: (v: boolean) => void; onDismiss?: () => void }) {
  const s = useSurface();
  const { height } = useWindowDimensions();
  const close = () => {
    onIsPresentedChange(false);
    onDismiss?.();
  };
  return (
    <Modal visible={isPresented} transparent animationType="slide" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: '#00000088', justifyContent: 'flex-end' }}>
        <Pressable style={{ flex: 1 }} onPress={close} />
        <View style={{ maxHeight: height * 0.9, backgroundColor: s.background, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 10 }}>
          <View style={{ alignSelf: 'center', width: 32, height: 4, borderRadius: 2, backgroundColor: s.outline, marginBottom: 6 }} />
          {children}
        </View>
      </View>
    </Modal>
  );
}

export function Popover({ children }: Common) {
  return <>{children}</>;
}

export function Alert() {
  return null;
}
export function ConfirmationDialog() {
  return null;
}
export function DisclosureGroup({ children, modifiers }: Common) {
  const i = useInterpreted(modifiers);
  return <View style={i.view}>{children}</View>;
}

function TabViewRoot({ children, modifiers }: Common) {
  const i = useInterpreted(modifiers);
  const { width } = useWindowDimensions();
  return (
    <RNScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} style={i.view}>
      {React.Children.map(children, (child) => (
        <View style={{ width }}>{child}</View>
      ))}
    </RNScrollView>
  );
}
function TabViewTab({ children }: Common) {
  return <>{children}</>;
}
TabViewRoot.Tab = TabViewTab;
export const TabView = TabViewRoot;

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

function Shape({ radius, modifiers }: Common & { radius?: number }) {
  const i = useInterpreted(modifiers);
  return <View style={[radius != null && { borderRadius: radius }, i.view]} />;
}

export const Shapes = {
  Rectangle: (p: Common) => <Shape {...p} />,
  RoundedRectangle: ({ cornerRadius, ...p }: Common & { cornerRadius?: number }) => (
    <Shape {...p} radius={cornerRadius ?? 8} />
  ),
  Circle: (p: Common) => <Shape {...p} radius={9999} />,
  Capsule: (p: Common) => <Shape {...p} radius={9999} />,
  Ellipse: (p: Common) => <Shape {...p} radius={9999} />,
};

export function withAnimation<T>(_config: unknown, block: () => T): T {
  return block();
}
