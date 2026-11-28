import * as React from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Sharing from 'expo-sharing';
import { FileText, Play, Share2, X } from 'lucide-react-native';
import type { ChatAttachment } from '@lucidity/shared';
import { cachedChatAttachment } from '@/lib/chatAttachmentCache';
import { playVideo } from '@/lib/playVideo';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useCodeColumn } from '@/components/native/lucidChatShared';

export function ChatAttachments({
  attachments,
  requestId,
  computerId,
  dark,
}: {
  attachments: ChatAttachment[];
  requestId?: string;
  computerId?: string;
  dark: boolean;
}) {
  const { content } = useCodeColumn();
  const account = useComputerDraftStore((state) => state.account);
  return (
    <View style={{ width: content, gap: 8 }}>
      {attachments.map((attachment) => (
        <AttachmentCard
          key={`${account}:${computerId}:${requestId}:${attachment.id}:${!!attachment.deleted}`}
          attachment={attachment}
          requestId={requestId}
          computerId={computerId}
          dark={dark}
        />
      ))}
    </View>
  );
}

function AttachmentCard({
  attachment,
  requestId,
  computerId,
  dark,
}: {
  attachment: ChatAttachment;
  requestId?: string;
  computerId?: string;
  dark: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [fullImage, setFullImage] = React.useState<string>();
  const active = React.useRef(true);
  const inFlight = React.useRef(false);
  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  React.useEffect(() => {
    if (attachment.deleted && requestId && computerId)
      void cachedChatAttachment(attachment, requestId, computerId, () => {}).catch(() => {});
  }, [attachment, requestId, computerId]);
  const foreground = dark ? '#F5F5F5' : '#171717';
  const muted = dark ? '#A6A6AC' : '#626269';
  const size =
    attachment.size < 1024 * 1024
      ? `${Math.ceil(attachment.size / 1024)} KB`
      : `${(attachment.size / 1024 / 1024).toFixed(1)} MB`;
  async function open(share = false) {
    if (inFlight.current || attachment.deleted) return;
    inFlight.current = true;
    setBusy(true);
    setProgress(0);
    try {
      const uri = await cachedChatAttachment(
        attachment,
        requestId ?? '',
        computerId ?? '',
        (fraction) => {
          if (active.current) setProgress(fraction);
        }
      );
      if (!active.current) return;
      if (
        share ||
        (!attachment.mediaType.startsWith('image/') && !attachment.mediaType.startsWith('video/'))
      )
        await Sharing.shareAsync(uri, { mimeType: attachment.mediaType });
      else if (attachment.mediaType.startsWith('video/')) playVideo(uri);
      else setFullImage(uri);
    } catch (error) {
      if (active.current)
        Alert.alert(
          'Attachment unavailable',
          error instanceof Error ? error.message : 'Try again when your computer is connected.'
        );
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: dark ? '#202023' : '#F0F0F3',
          borderColor: dark ? '#44444B' : '#DADAE0',
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${attachment.deleted ? 'Deleted' : 'Open'} ${attachment.name}`}
        accessibilityState={{ disabled: busy || !!attachment.deleted, busy }}
        disabled={busy || attachment.deleted}
        onPress={() => void open()}
        style={({ pressed }) => [styles.open, { opacity: pressed || attachment.deleted ? 0.5 : 1 }]}
      >
        <View style={styles.thumbnail}>
          {busy ? (
            <ActivityIndicator color={muted} />
          ) : attachment.preview && !attachment.deleted ? (
            <Image
              source={{ uri: `data:image/jpeg;base64,${attachment.preview.dataBase64}` }}
              style={styles.image}
              resizeMode="contain"
            />
          ) : attachment.mediaType.startsWith('video/') ? (
            <Play color={muted} size={24} />
          ) : (
            <FileText color={muted} size={24} />
          )}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text numberOfLines={2} style={{ color: foreground, fontSize: 15, fontWeight: '600' }}>
            {attachment.name}
          </Text>
          <Text style={{ color: muted, fontSize: 12 }}>
            {attachment.deleted
              ? 'Deleted'
              : busy
                ? `Downloading… ${Math.round(progress * 100)}%`
                : size}
          </Text>
          {attachment.caption ? (
            <Text numberOfLines={2} style={{ color: muted, fontSize: 13 }}>
              {attachment.caption}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Share ${attachment.name}`}
        disabled={busy || attachment.deleted}
        onPress={() => void open(true)}
        style={styles.action}
      >
        <Share2 color={muted} size={19} />
      </Pressable>
      <Modal
        visible={!!fullImage && !attachment.deleted}
        onRequestClose={() => setFullImage(undefined)}
        animationType="fade"
      >
        <View style={styles.viewer}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ flex: 1 }}
            minimumZoomScale={1}
            maximumZoomScale={4}
            centerContent
          >
            {fullImage ? (
              <Image
                accessibilityLabel={attachment.name}
                source={{ uri: fullImage }}
                resizeMode="contain"
                style={{ width: '100%', height: '100%' }}
              />
            ) : null}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close image"
            onPress={() => setFullImage(undefined)}
            style={styles.close}
          >
            <X color="white" size={24} />
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}
const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
  thumbnail: { width: 52, height: 56, alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%', borderRadius: 6 },
  action: { width: 44, minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  viewer: { flex: 1, backgroundColor: '#111' },
  close: {
    position: 'absolute',
    right: 16,
    top: 56,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#333C',
    borderRadius: 22,
  },
});
