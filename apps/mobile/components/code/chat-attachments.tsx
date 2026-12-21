import * as React from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { FileText, Play } from 'lucide-react-native';
import type { ChatAttachment } from '@lucidity/shared';
import { cachedChatAttachment } from '@/lib/chatAttachmentCache';
import { useComputerStore } from '@/stores/computerStore';
import { AttachmentAction, ChatAttachmentImage } from './chat-attachment-image';
import { useAttachmentAction, type AttachmentScope } from './chat-attachment-actions';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useCodeColumn } from '@/components/native/lucidChatShared';

type AttachmentProps = {
  attachments: ChatAttachment[];
  requestId?: string;
  computerId?: string;
  messageId?: string;
  dark: boolean;
};

const attachmentKey = (attachment: ChatAttachment) => JSON.stringify([attachment.id, attachment.sha256, !!attachment.deleted]);

export function ChatAttachments(props: AttachmentProps) {
  const account = useComputerDraftStore(state => state.account);
  const computerAccount = useComputerStore(state => state.account);
  const pairedComputer = useComputerStore(state => state.presence?.computer?.id);
  const scope = React.useMemo(() => account && computerAccount === account && props.computerId &&
    pairedComputer === props.computerId && props.requestId
    ? { account, computerId: props.computerId, requestId: props.requestId } : undefined,
  [account, computerAccount, pairedComputer, props.computerId, props.requestId]);
  return <MessageAttachments key={JSON.stringify([account, computerAccount, pairedComputer, props.computerId, props.requestId, props.messageId])}
    {...props} scope={scope} />;
}

function MessageAttachments({ attachments, dark, scope }: AttachmentProps & { scope?: AttachmentScope }) {
  const { content } = useCodeColumn();
  const [selected, setSelected] = React.useState<string>();
  const images = attachments.filter(attachment => !attachment.deleted && attachment.mediaType.startsWith('image/'));
  const index = images.findIndex(attachment => attachmentKey(attachment) === selected);
  const image = images[index];
  const move = (step: -1 | 1) => {
    const next = images[index + step];
    if (index >= 0 && next) setSelected(current => current === selected ? attachmentKey(next) : current);
  };
  return (
    <View style={{ width: content, gap: 8 }}>
      {attachments.map(attachment => (
        <AttachmentCard key={attachmentKey(attachment)} attachment={attachment} scope={scope} dark={dark}
          onImage={() => setSelected(attachmentKey(attachment))} />
      ))}
      {image && selected && scope ? (
        <Modal visible animationType="fade" onRequestClose={() => setSelected(undefined)}>
          <ChatAttachmentImage imageKey={selected} attachment={image} scope={scope}
            index={index} count={images.length} move={move} close={() => setSelected(undefined)} />
        </Modal>
      ) : null}
    </View>
  );
}

function AttachmentCard({ attachment, scope, dark, onImage }: {
  attachment: ChatAttachment;
  scope?: AttachmentScope;
  dark: boolean;
  onImage: () => void;
}) {
  const { busy, progress, run } = useAttachmentAction(attachment, scope);
  React.useEffect(() => {
    if (attachment.deleted && scope)
      void cachedChatAttachment(attachment, scope.requestId, scope.computerId, () => {}).catch(() => {});
  }, [attachment, scope]);
  const image = attachment.mediaType.startsWith('image/');
  const disabled = !!busy || !!attachment.deleted || !scope;
  const foreground = dark ? '#F5F5F5' : '#171717';
  const muted = dark ? '#A6A6AC' : '#626269';
  const size =
    attachment.size < 1024 * 1024
      ? `${Math.ceil(attachment.size / 1024)} KB`
      : `${(attachment.size / 1024 / 1024).toFixed(1)} MB`;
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
        accessibilityState={{ disabled, busy: !!busy }}
        disabled={disabled}
        onPress={() => image ? onImage() : void run('open')}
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
      {image && <AttachmentAction action="save" name={attachment.name} color={muted} disabled={disabled}
        onPress={() => void run('save')} compact />}
      <AttachmentAction action="share" name={attachment.name} color={muted} disabled={disabled}
        onPress={() => void run('share')} compact />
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
});
