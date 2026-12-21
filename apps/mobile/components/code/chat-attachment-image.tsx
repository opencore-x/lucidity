import * as React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ChevronLeft, ChevronRight, Download, Share2, X } from 'lucide-react-native';
import type { ChatAttachment } from '@lucidity/shared';
import { useAttachmentAction, type AttachmentScope } from './chat-attachment-actions';
import { ZoomableChatImage } from './zoomable-chat-image';

export function AttachmentAction({ action, name, color, disabled, onPress, compact = false }: {
  action: 'save' | 'share';
  name: string;
  color: string;
  disabled: boolean;
  onPress: () => void;
  compact?: boolean;
}) {
  const Icon = action === 'save' ? Download : Share2;
  return (
    <Pressable accessibilityRole="button"
      accessibilityLabel={action === 'save' ? `Save ${name} to Files` : `Share ${name}`}
      disabled={disabled} onPress={onPress} style={[styles.action, disabled && styles.disabled]}>
      <Icon color={color} size={compact ? 16 : 20} />
      <Text style={{ color, fontSize: compact ? 11 : 13 }}>{action === 'save' ? 'Save' : 'Share'}</Text>
    </Pressable>
  );
}

export function ChatAttachmentImage({ imageKey, attachment, scope, close, index, count, move }: {
  imageKey: string;
  attachment: ChatAttachment;
  scope: AttachmentScope;
  close: () => void;
  index: number;
  count: number;
  move: (step: -1 | 1) => void;
}) {
  const safe = useSafeAreaInsets();
  return (
    <GestureHandlerRootView accessibilityViewIsModal style={[styles.viewer, { paddingTop: safe.top, paddingBottom: safe.bottom,
      paddingLeft: safe.left, paddingRight: safe.right }]}>
      <View style={styles.bar}>
        <Text numberOfLines={1} style={styles.title}>{attachment.name}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close image" onPress={close} style={styles.action}>
          <X color="white" size={24} />
        </Pressable>
      </View>
      <ImageContent key={imageKey} attachment={attachment} scope={scope} move={move} />
      {count > 1 && <View style={[styles.bar, styles.actions]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous image" disabled={index === 0}
          onPress={() => move(-1)} style={[styles.action, index === 0 && styles.disabled]}>
          <ChevronLeft color="white" size={24} />
        </Pressable>
        <Text accessibilityLiveRegion="polite" accessibilityLabel={`Image ${index + 1} of ${count}`} style={styles.white}>
          {index + 1} of {count}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next image" disabled={index === count - 1}
          onPress={() => move(1)} style={[styles.action, index === count - 1 && styles.disabled]}>
          <ChevronRight color="white" size={24} />
        </Pressable>
      </View>}
    </GestureHandlerRootView>
  );
}

function ImageContent({ attachment, scope, move }: {
  attachment: ChatAttachment;
  scope: AttachmentScope;
  move: (step: -1 | 1) => void;
}) {
  const { busy, error, run } = useAttachmentAction(attachment, scope);
  const [uri, setUri] = React.useState<string>();
  const visible = React.useRef(false);
  const runRef = React.useRef(run);
  runRef.current = run;
  const load = React.useCallback(() => {
    void runRef.current('preview').then(result => {
      if (result && visible.current) setUri(result);
    });
  }, []);
  React.useLayoutEffect(() => {
    visible.current = true;
    load();
    return () => { visible.current = false; };
  }, [load]);
  const thumbnail = attachment.preview && `data:image/jpeg;base64,${attachment.preview.dataBase64}`;
  return (
    <>
      <View style={styles.imageArea}>
        <ZoomableChatImage uri={uri ?? thumbnail} name={attachment.name} move={move} />
        {!uri && !error ? <View pointerEvents="none" style={styles.loading}>
          <ActivityIndicator color="white" />
        </View> : null}
        {error ? <View style={styles.problem}>
          <Text accessibilityRole="alert" style={styles.white}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={load} style={styles.action}>
            <Text style={styles.white}>Retry</Text>
          </Pressable>
        </View> : null}
      </View>
      <View style={[styles.bar, styles.actions]}>
        <AttachmentAction action="save" name={attachment.name} color="white" disabled={!!busy} onPress={() => void run('save')} />
        <AttachmentAction action="share" name={attachment.name} color="white" disabled={!!busy} onPress={() => void run('share')} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: '#111' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 8 },
  title: { flex: 1, color: 'white', fontSize: 15, fontWeight: '600' },
  action: { minWidth: 44, minHeight: 44, padding: 4, gap: 3, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.45 },
  actions: { justifyContent: 'center', gap: 20 },
  imageArea: { flex: 1, justifyContent: 'center' },
  loading: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  problem: { paddingHorizontal: 16, paddingTop: 8, alignItems: 'center', backgroundColor: '#252525' },
  white: { color: 'white' },
});
