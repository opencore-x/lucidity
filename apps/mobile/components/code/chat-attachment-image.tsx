import * as React from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Download, Share2, X } from 'lucide-react-native';
import type { ChatAttachment } from '@lucidity/shared';
import { useAttachmentAction, type AttachmentScope } from './chat-attachment-actions';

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

export function ChatAttachmentImage({ attachment, scope, close }: {
  attachment: ChatAttachment;
  scope: AttachmentScope;
  close: () => void;
}) {
  const safe = useSafeAreaInsets();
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
    <Modal visible animationType="fade" onRequestClose={close}>
      <View accessibilityViewIsModal style={[styles.viewer, { paddingTop: safe.top, paddingBottom: safe.bottom,
        paddingLeft: safe.left, paddingRight: safe.right }]}>
        <View style={styles.bar}>
          <Text numberOfLines={1} style={styles.title}>{attachment.name}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close image" onPress={close} style={styles.action}>
            <X color="white" size={24} />
          </Pressable>
        </View>
        <View style={styles.imageArea}>
          <ScrollView style={styles.fill} contentContainerStyle={styles.fill}
            minimumZoomScale={1} maximumZoomScale={4} centerContent>
            {uri || thumbnail ? <Image accessibilityLabel={attachment.name}
              source={{ uri: uri ?? thumbnail }} resizeMode="contain" style={styles.image} /> : null}
          </ScrollView>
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
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: '#111' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 8 },
  title: { flex: 1, color: 'white', fontSize: 15, fontWeight: '600' },
  action: { minWidth: 44, minHeight: 44, padding: 4, gap: 3, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.45 },
  actions: { justifyContent: 'center', gap: 20 },
  fill: { flex: 1 },
  image: { width: '100%', height: '100%' },
  imageArea: { flex: 1, justifyContent: 'center' },
  loading: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  problem: { paddingHorizontal: 16, paddingTop: 8, alignItems: 'center', backgroundColor: '#252525' },
  white: { color: 'white' },
});
