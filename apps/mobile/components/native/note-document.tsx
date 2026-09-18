import * as React from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bold,
  BookOpen,
  Check,
  Code2,
  FileText,
  Heading2,
  Link2,
  List,
  Pencil,
} from 'lucide-react-native';
import Markdown from 'react-native-markdown-display';
import { parseFrontmatter } from '@lucidity/shared';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';
import { obsidianMarkdown } from '@/lib/notes/vault-browser';
import { insertMarkdown, type MarkdownAction, type TextSelection } from '@/lib/notes/markdown-edit';

interface NoteDocumentProps {
  path: string;
  body: string;
  draft: string;
  editing: boolean;
  dirty: boolean;
  saving: boolean;
  openingAttachment?: boolean;
  /** Height of native navigation above the React Native content root. */
  keyboardVerticalOffset?: number;
  onDraftChange(value: string): void;
  onBeginEditing(): void;
  onSave(): void;
  onOpenLink(href: string): boolean;
}

/** Shared by the real note route and the isolated visual fixture. Storage and
 * draft ownership stay in the route; switching to Read previews unsaved text. */
export function NoteDocument(props: NoteDocumentProps) {
  const colors = useThemeColors();
  const dark = useColorScheme().colorScheme === 'dark';
  const safe = useSafeAreaInsets();
  const accent = dark ? '#9CBFFF' : '#285DA8';
  const surface = dark ? '#191A1B' : '#F4F5F4';
  const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
  const [mode, setMode] = React.useState<'read' | 'source'>(props.editing ? 'source' : 'read');
  const [selection, setSelection] = React.useState<TextSelection>({ start: 0, end: 0 });
  const [keyboardUp, setKeyboardUp] = React.useState(Keyboard.isVisible());
  const input = React.useRef<TextInput>(null);
  React.useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setKeyboardUp(true)
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  React.useEffect(() => {
    if (!props.editing) setMode('read');
  }, [props.editing]);
  const filename = props.path.split('/').pop() ?? props.path;
  const parent = props.path.includes('/')
    ? props.path.slice(0, props.path.lastIndexOf('/'))
    : 'Lucidity';
  const words = (props.editing ? props.draft : props.body)
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const preview =
    mode === 'read' ? (props.editing ? parseFrontmatter(props.draft).body : props.body) : '';

  function format(action: MarkdownAction) {
    const next = insertMarkdown(props.draft, selection, action);
    props.onDraftChange(next.text);
    setSelection(next.selection);
    input.current?.focus();
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={props.keyboardVerticalOffset ?? 0}>
      <View
        style={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: 16,
          gap: 16,
          borderBottomWidth: 0.5,
          borderBottomColor: colors.border,
        }}>
        <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <FileText size={17} strokeWidth={1.5} color={colors.mutedForeground} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text
              selectable
              numberOfLines={1}
              style={{ color: colors.mutedForeground, fontFamily: FONTS.regular, fontSize: 11 }}>
              {parent}
            </Text>
            <Text
              selectable
              numberOfLines={1}
              style={{ color: colors.foreground, fontFamily: mono, fontSize: 13 }}>
              {filename}
            </Text>
          </View>
          {props.editing && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save note"
              disabled={props.saving}
              onPress={props.onSave}
              style={({ pressed }) => ({
                minWidth: 68,
                minHeight: 44,
                paddingHorizontal: 10,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                borderRadius: 9,
                backgroundColor: surface,
                opacity: pressed || props.saving ? 0.6 : 1,
              })}>
              {props.saving ? (
                <ActivityIndicator color={accent} />
              ) : (
                <>
                  <Check size={16} color={colors.foreground} strokeWidth={2} />
                  <Text
                    style={{ color: colors.foreground, fontFamily: FONTS.semibold, fontSize: 13 }}>
                    Save
                  </Text>
                </>
              )}
            </Pressable>
          )}
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}>
          <View
            accessibilityRole="tablist"
            style={{
              flexDirection: 'row',
              padding: 3,
              borderRadius: 11,
              backgroundColor: surface,
            }}>
            {(
              [
                ['read', 'Read', BookOpen],
                ['source', 'Edit', Pencil],
              ] as const
            ).map(([value, title, Icon]) => (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityLabel={title === 'Edit' ? 'Edit Markdown' : 'Read note'}
                accessibilityState={{ selected: mode === value }}
                hitSlop={{ top: 3, bottom: 3 }}
                disabled={props.saving}
                onPress={() => {
                  if (value === 'source') props.onBeginEditing();
                  setMode(value);
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 7,
                  minHeight: 38,
                  paddingHorizontal: 15,
                  borderRadius: 8,
                  backgroundColor: mode === value ? colors.background : 'transparent',
                  opacity: pressed ? 0.65 : 1,
                })}>
                <Icon
                  size={14}
                  color={mode === value ? colors.foreground : colors.mutedForeground}
                  strokeWidth={1.5}
                />
                <Text
                  style={{
                    color: mode === value ? colors.foreground : colors.mutedForeground,
                    fontFamily: FONTS.medium,
                    fontSize: 13,
                  }}>
                  {title}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text
            accessibilityLiveRegion="polite"
            style={{
              color: props.dirty ? accent : colors.mutedForeground,
              fontFamily: FONTS.regular,
              fontSize: 11,
            }}>
            {props.dirty ? 'Unsaved changes' : 'Markdown'}
          </Text>
        </View>
      </View>
      {mode === 'source' ? (
        <TextInput
          ref={input}
          accessibilityLabel="Markdown source"
          value={props.draft}
          onChangeText={props.onDraftChange}
          selection={selection}
          onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
          editable={!props.saving}
          multiline
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          smartInsertDelete={false}
          spellCheck={false}
          placeholder={'# Untitled\n\nStart writing…'}
          placeholderTextColor={colors.mutedForeground}
          style={{
            flex: 1,
            color: colors.foreground,
            fontFamily: mono,
            fontSize: 15,
            lineHeight: 25,
            padding: 22,
            paddingTop: 24,
            textAlignVertical: 'top',
          }}
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 24,
            paddingTop: 20,
            maxWidth: 720,
            width: '100%',
            alignSelf: 'center',
          }}>
          <Markdown
            onLinkPress={props.onOpenLink}
            rules={{
              image: (node) => (
                <Text
                  key={node.key}
                  accessibilityRole="link"
                  style={{ color: accent, paddingVertical: 8 }}
                  onPress={() => {
                    const source = node.attributes.src as string;
                    if (/^https?:/i.test(source))
                      Alert.alert(
                        'Open external image?',
                        'Opening this image contacts the website hosting it.',
                        [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Open',
                            onPress: () => {
                              void Linking.openURL(source).catch(() =>
                                Alert.alert('Could not open image')
                              );
                            },
                          },
                        ]
                      );
                    else props.onOpenLink(source);
                  }}>
                  {node.attributes.alt || 'Open image attachment'}
                </Text>
              ),
            }}
            style={{
              body: {
                color: colors.foreground,
                fontFamily: FONTS.regular,
                fontSize: 16,
                lineHeight: 26,
              },
              heading1: {
                color: colors.foreground,
                fontFamily: FONTS.bold,
                fontSize: 28,
                lineHeight: 36,
                letterSpacing: -0.6,
                marginTop: 4,
                marginBottom: 14,
              },
              heading2: {
                color: colors.foreground,
                fontFamily: FONTS.semibold,
                fontSize: 21,
                lineHeight: 29,
                marginTop: 24,
                marginBottom: 8,
              },
              heading3: {
                color: colors.foreground,
                fontFamily: FONTS.semibold,
                fontSize: 17,
                lineHeight: 25,
                marginTop: 16,
                marginBottom: 6,
              },
              paragraph: { marginTop: 8, marginBottom: 8 },
              strong: { fontFamily: FONTS.bold, fontWeight: 'normal' },
              link: { color: accent },
              code_inline: {
                color: colors.foreground,
                fontFamily: mono,
                backgroundColor: surface,
                fontSize: 13,
              },
              fence: {
                color: colors.foreground,
                fontFamily: mono,
                fontSize: 13,
                lineHeight: 21,
                backgroundColor: surface,
                borderWidth: 0,
                borderRadius: 10,
                padding: 16,
              },
              code_block: {
                color: colors.foreground,
                fontFamily: mono,
                fontSize: 13,
                backgroundColor: surface,
                borderWidth: 0,
                borderRadius: 10,
                padding: 16,
              },
              blockquote: {
                backgroundColor: 'transparent',
                borderColor: colors.border,
                borderLeftWidth: 2,
                paddingHorizontal: 14,
                marginVertical: 12,
              },
              hr: { backgroundColor: colors.border, height: 0.5, marginVertical: 20 },
            }}>
            {obsidianMarkdown(preview)}
          </Markdown>
          {props.openingAttachment && <ActivityIndicator accessibilityLabel="Opening attachment" />}
        </ScrollView>
      )}
      <View
        style={{
          borderTopWidth: 0.5,
          borderTopColor: colors.border,
          paddingHorizontal: 16,
          paddingBottom: mode === 'source' && keyboardUp ? 4 : safe.bottom,
        }}>
        {mode === 'source' ? (
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 10, alignItems: 'center' }}>
            {(
              [
                ['heading', 'Heading', Heading2],
                ['bold', 'Bold', Bold],
                ['list', 'Bullet list', List],
                ['link', 'Insert link', Link2],
                ['code', 'Inline code', Code2],
              ] as const
            ).map(([action, label, Icon]) => (
              <Pressable
                key={action}
                accessibilityRole="button"
                accessibilityLabel={label}
                disabled={props.saving}
                onPress={() => format(action)}
                style={({ pressed }) => ({
                  minWidth: 44,
                  minHeight: 46,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: pressed ? surface : 'transparent',
                  borderRadius: 8,
                })}>
                <Icon size={18} color={colors.mutedForeground} strokeWidth={1.5} />
              </Pressable>
            ))}
          </ScrollView>
        ) : (
          <View
            style={{
              minHeight: 36,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}>
            <Text
              numberOfLines={1}
              style={{ flex: 1, color: colors.mutedForeground, fontFamily: mono, fontSize: 10 }}>
              {filename}
            </Text>
            <Text
              style={{
                color: colors.mutedForeground,
                fontFamily: FONTS.regular,
                fontSize: 11,
                fontVariant: ['tabular-nums'],
              }}>
              {words} {words === 1 ? 'word' : 'words'}
            </Text>
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
