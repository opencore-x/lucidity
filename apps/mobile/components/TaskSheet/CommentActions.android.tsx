import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Box, DropdownMenu, DropdownMenuItem, HorizontalDivider, Host, Text } from '@expo/ui/jetpack-compose';
import { padding, size } from '@expo/ui/jetpack-compose/modifiers';
import { Ellipsis } from 'lucide-react-native';
import { openContentReport } from '@/lib/reportContent';
import { shareTask } from '@/lib/shareTask';
import { COLORS } from '@/lib/theme';

/** Keep the RN trigger outside the native host so its touches are not intercepted. */
export function CommentActions({ taskId, commentId, scheme, details }: {
  taskId: string;
  commentId: string;
  scheme: 'light' | 'dark';
  details: string[];
}) {
  const [expanded, setExpanded] = useState(false);
  return <View style={{ width: 44, height: 44 }}>
    <Host matchContents colorScheme={scheme} style={{ position: 'absolute', inset: 0 }}>
      <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
        <DropdownMenu.Trigger><Box modifiers={[size(44, 44)]} /></DropdownMenu.Trigger>
        <DropdownMenu.Items>
          <Text color={COLORS[scheme].mutedForeground} style={{ typography: 'bodySmall' }} modifiers={[padding(16, 8, 16, 8)]}>
            {details.join('\n')}
          </Text>
          <HorizontalDivider />
          {[
            { label: 'Share comment', run: () => void shareTask({ taskId, commentId }) },
            { label: 'Report comment', run: () => openContentReport('comment', commentId) },
          ].map(({ label, run }) => <DropdownMenuItem key={label} onClick={() => { setExpanded(false); run(); }}>
            <DropdownMenuItem.Text><Text>{label}</Text></DropdownMenuItem.Text>
          </DropdownMenuItem>)}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
    <Pressable onPress={() => setExpanded(true)} accessibilityRole="button" accessibilityLabel="Comment actions"
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Ellipsis size={20} color={COLORS[scheme].mutedForeground} />
    </Pressable>
  </View>;
}
