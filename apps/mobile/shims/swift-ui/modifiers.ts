import type { TextStyle, ViewStyle } from 'react-native';

import { PS_TO_RN_FAMILY, TEXT_STYLE_SIZE, WEIGHT } from './tokens';

export type ModifierConfig = { $type: string; [key: string]: any };

/**
 * What a `modifiers` array means to the Android fallback renderer.
 *
 * A modifier is a plain `{ $type, ...params }` object built by `createModifier` — no native
 * code involved on the JS side — so the whole array is readable from here. Most of them are
 * a React Native style under a SwiftUI name; the rest are behaviour a component has to act
 * on itself, which is why they come back as their own fields rather than folded into a style.
 */
export type Interpreted = {
  view: ViewStyle;
  text: TextStyle;
  numberOfLines?: number;
  ellipsizeMode?: 'head' | 'middle' | 'tail';
  adjustsFontSizeToFit?: boolean;
  onTap?: () => void;
  onAppear?: () => void;
  onSubmit?: () => void;
  refresh?: () => Promise<void>;
  disabled: boolean;
  hidden: boolean;
  glass: boolean;
  tint?: string;
  buttonStyle?: string;
  listStyle?: string;
  pickerStyle?: string;
  textFieldStyle?: string;
  controlSize?: string;
  rowBackground?: string;
  rowSeparatorHidden: boolean;
  rowInsets?: { top?: number; leading?: number; bottom?: number; trailing?: number };
  sectionTopMargin?: number;
  keyboardType?: string;
  textContentType?: string;
  autocapitalize?: 'none' | 'words' | 'sentences' | 'characters';
  autocorrect?: boolean;
  submitLabel?: string;
  labelsHidden: boolean;
  aspectRatio?: number;
  contentMode?: 'fit' | 'fill';
  scrollIndicators?: boolean;
  /** `scrollDismissesKeyboard`, translated to the RN prop of the same job. */
  keyboardDismissMode?: 'none' | 'on-drag' | 'interactive';
  /**
   * Set when a `frame` asked to fill an axis. SwiftUI propagates that demand up through the
   * containers in between, so a Button whose LABEL wants infinite width stretches too — which
   * is how the three social buttons end up equal width, and the one thing a container cannot
   * work out from its own modifiers.
   */
  wantsFlex?: 'main' | 'cross';
};

const ALIGN: Record<string, ViewStyle['alignItems']> = {
  leading: 'flex-start',
  trailing: 'flex-end',
  center: 'center',
  top: 'flex-start',
  bottom: 'flex-end',
};

const KEYBOARD: Record<string, string> = {
  'email-address': 'email-address',
  numeric: 'numeric',
  'phone-pad': 'phone-pad',
  'decimal-pad': 'decimal-pad',
  url: 'url',
  'web-search': 'web-search',
  'numbers-and-punctuation': 'numbers-and-punctuation',
  'name-phone-pad': 'name-phone-pad',
  'ascii-capable': 'ascii-capable',
  default: 'default',
};

function empty(): Interpreted {
  return {
    view: {},
    text: {},
    disabled: false,
    hidden: false,
    glass: false,
    rowSeparatorHidden: false,
    labelsHidden: false,
  };
}

/**
 * The axis of the stack a view is sitting in.
 *
 * `frame({ maxWidth: Infinity })` is SwiftUI for "take all the space you are offered", and what
 * that means in flexbox depends entirely on which way the parent runs. Along the parent's main
 * axis it is `flexGrow: 1` with a zero basis, which is what makes three social buttons share a
 * row equally; across it, it is `alignSelf: 'stretch'`. Getting it wrong the obvious way
 * (`width: '100%'`) makes each button as wide as the whole row and the last two fall off screen.
 */
export type Axis = 'row' | 'column';

function fill(out: Interpreted, alongMainAxis: boolean) {
  if (alongMainAxis) {
    out.view.flexGrow = 1;
    out.view.flexShrink = 1;
    out.view.flexBasis = 0;
  } else {
    out.view.alignSelf = 'stretch';
  }
}

export function interpret(modifiers?: ModifierConfig[] | null, axis: Axis = 'column'): Interpreted {
  const out = empty();
  if (!modifiers) return out;

  for (const m of modifiers) {
    if (!m || typeof m !== 'object') continue;
    const p: any = m;
    switch (m.$type) {
      case 'frame': {
        if (p.width != null) out.view.width = p.width;
        if (p.height != null) out.view.height = p.height;
        if (p.minWidth != null) out.view.minWidth = p.minWidth;
        if (p.minHeight != null) out.view.minHeight = p.minHeight;
        if (p.maxWidth === Number.POSITIVE_INFINITY) {
          out.wantsFlex = axis === 'row' ? 'main' : 'cross';
          fill(out, axis === 'row');
        } else if (p.maxWidth != null) out.view.maxWidth = p.maxWidth;
        if (p.maxHeight === Number.POSITIVE_INFINITY) {
          out.wantsFlex = axis === 'column' ? 'main' : 'cross';
          fill(out, axis === 'column');
        } else if (p.maxHeight != null) out.view.maxHeight = p.maxHeight;
        if (p.alignment) {
          const a = ALIGN[p.alignment] ?? 'center';
          out.view.alignItems = a;
          // `alignItems` has values `justifyContent` does not; only the four shared ones can
          // cross over, and the rest centre.
          out.view.justifyContent =
            a === 'flex-start' || a === 'flex-end' || a === 'center' ? a : 'center';
        }
        break;
      }
      case 'padding': {
        const q = p ?? {};
        // A bare `padding()` is SwiftUI's system default, which is 16 on every edge.
        const bare =
          q.all == null &&
          q.horizontal == null &&
          q.vertical == null &&
          q.top == null &&
          q.bottom == null &&
          q.leading == null &&
          q.trailing == null;
        if (bare) out.view.padding = 16;
        if (q.all != null) out.view.padding = q.all;
        if (q.horizontal != null) out.view.paddingHorizontal = q.horizontal;
        if (q.vertical != null) out.view.paddingVertical = q.vertical;
        if (q.top != null) out.view.paddingTop = q.top;
        if (q.bottom != null) out.view.paddingBottom = q.bottom;
        if (q.leading != null) out.view.paddingLeft = q.leading;
        if (q.trailing != null) out.view.paddingRight = q.trailing;
        break;
      }
      case 'background':
      case 'containerBackground':
        if (typeof p.color === 'string') out.view.backgroundColor = p.color;
        break;
      case 'backgroundOverlay':
        if (typeof p.color === 'string') out.view.backgroundColor = p.color;
        break;
      case 'foregroundStyle':
        if (typeof p.color === 'string') out.text.color = p.color;
        break;
      case 'tint':
        if (typeof p.color === 'string') out.tint = p.color;
        break;
      case 'font': {
        if (p.family) out.text.fontFamily = PS_TO_RN_FAMILY[p.family] ?? p.family;
        if (p.size != null) out.text.fontSize = p.size;
        else if (p.textStyle) out.text.fontSize = TEXT_STYLE_SIZE[p.textStyle] ?? 17;
        if (p.weight) out.text.fontWeight = WEIGHT[p.weight];
        if (p.design === 'monospaced') out.text.fontFamily = 'monospace';
        // `headline` is semibold in SwiftUI even though its size matches `body`.
        if (p.textStyle === 'headline' && !p.weight) out.text.fontWeight = '600';
        break;
      }
      case 'cornerRadius':
        out.view.borderRadius = p.radius;
        break;
      case 'clipShape':
        out.view.overflow = 'hidden';
        if (p.shape === 'circle' || p.shape === 'capsule') out.view.borderRadius = 9999;
        else if (p.cornerRadius != null) out.view.borderRadius = p.cornerRadius;
        break;
      case 'opacity':
        out.view.opacity = p.value;
        break;
      case 'offset':
        out.view.transform = [
          ...((out.view.transform as any[]) ?? []),
          { translateX: p.x ?? 0 },
          { translateY: p.y ?? 0 },
        ];
        break;
      case 'scaleEffect':
        out.view.transform = [
          ...((out.view.transform as any[]) ?? []),
          { scaleX: p.x ?? 1 },
          { scaleY: p.y ?? 1 },
        ];
        break;
      case 'hidden':
        out.hidden = p.hidden !== false;
        break;
      case 'disabled':
        out.disabled = p.disabled !== false;
        break;
      case 'lineLimit':
        // `lineLimit()` with nothing is SwiftUI for "no limit"; `{min,max}` caps at the max.
        out.numberOfLines = p.limit ?? p.max ?? 0;
        break;
      case 'truncationMode':
        out.ellipsizeMode = p.mode;
        break;
      case 'minimumScaleFactor':
        out.adjustsFontSizeToFit = true;
        break;
      case 'lineSpacing':
        if (p.value != null && out.text.fontSize != null)
          out.text.lineHeight = out.text.fontSize + p.value;
        break;
      case 'multilineTextAlignment':
        out.text.textAlign =
          p.alignment === 'leading' ? 'left' : p.alignment === 'trailing' ? 'right' : 'center';
        break;
      case 'onTapGesture':
        out.onTap = p.eventListener;
        break;
      case 'onAppear':
        out.onAppear = p.eventListener;
        break;
      case 'onSubmit':
        out.onSubmit = p.eventListener;
        break;
      case 'refreshable':
        out.refresh = p.eventListener;
        break;
      case 'glassEffect':
        out.glass = true;
        if (p.cornerRadius != null) out.view.borderRadius = p.cornerRadius;
        if (p.shape === 'capsule' || p.shape === 'circle') out.view.borderRadius = 9999;
        if (typeof p.glass?.tint === 'string') out.tint = p.glass.tint;
        break;
      case 'buttonStyle':
        out.buttonStyle = p.style;
        break;
      case 'listStyle':
        out.listStyle = p.style;
        break;
      case 'pickerStyle':
        out.pickerStyle = p.style;
        break;
      case 'textFieldStyle':
        out.textFieldStyle = p.style;
        break;
      case 'controlSize':
        out.controlSize = p.size;
        break;
      case 'listRowBackground':
        if (typeof p.color === 'string') out.rowBackground = p.color;
        break;
      case 'listRowSeparator':
        out.rowSeparatorHidden = p.visibility === 'hidden';
        break;
      case 'listRowInsets':
        out.rowInsets = p;
        break;
      case 'listSectionMargins':
        if (p.edges === 'top' || p.edges === 'all' || p.edges == null)
          out.sectionTopMargin = p.length;
        break;
      case 'keyboardType':
        out.keyboardType = KEYBOARD[p.keyboardType] ?? 'default';
        break;
      case 'textContentType':
        out.textContentType = p.textContentType;
        break;
      case 'textInputAutocapitalization':
        out.autocapitalize =
          p.autocapitalization === 'never' ? 'none' : (p.autocapitalization ?? 'sentences');
        break;
      case 'autocorrectionDisabled':
        out.autocorrect = p.disabled === false;
        break;
      case 'submitLabel':
        out.submitLabel = p.submitLabel;
        break;
      case 'labelsHidden':
        out.labelsHidden = true;
        break;
      case 'aspectRatio':
        out.aspectRatio = p.ratio;
        out.contentMode = p.contentMode;
        break;
      case 'scrollIndicators':
        out.scrollIndicators = p.visibility === 'visible' || p.visibility === 'automatic';
        break;
      case 'scrollDismissesKeyboard':
        out.keyboardDismissMode =
          p.mode === 'never' ? 'none' : p.mode === 'interactively' ? 'interactive' : 'on-drag';
        break;
      default:
        // Everything else is either iOS chrome with no Android counterpart (`presentationDetents`,
        // `symbolEffect`, `contentShape`) or a no-op here (`resizable`, `scrollTargetLayout`).
        // Ignoring them is the correct fallback: they change how something looks, never whether
        // it renders.
        break;
    }
  }

  if (out.aspectRatio != null) out.view.aspectRatio = out.aspectRatio;
  if (out.hidden) out.view.display = 'none';
  if (out.disabled) out.view.opacity = ((out.view.opacity as number) ?? 1) * 0.4;
  return out;
}

/** Text styling has to reach the `<Text>` itself, not the box around it. */
export function splitTextStyle(i: Interpreted) {
  return { container: i.view, text: i.text };
}
