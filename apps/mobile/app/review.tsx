import * as React from 'react';
import { Stack } from 'expo-router';
import {
  Host,
  List,
  Section,
  VStack,
  HStack,
  Button,
  Spacer,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  listSectionMargins,
  foregroundStyle,
  font,
  buttonStyle,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { usePendingProposals, useDecideProposal } from '@/hooks/useProposals';
import type { ProposalWithEvidence } from '@lucidity/shared';

const MUTED = '#8E8E93';
const RED = '#FF453A';
const BLUE = '#0A84FF';

function evidenceLine(p: ProposalWithEvidence): string | null {
  if (!p.evidence) return null;
  const at = new Date(p.evidence.capturedAt).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `“${p.evidence.quote}” — ${at}`;
}

/**
 * Everything Lucid inferred, waiting on a yes or no.
 *
 * Lives at the top level rather than under `journal/` because it isn't only about the journal:
 * habits (M2 #61) land in the same queue by design, and filing it under journal would make the
 * second source look like a special case. One queue is the point.
 *
 * Every row shows the words that caused it. A proposal you can't check is one you have to
 * accept on faith, and a queue of those is one people stop opening — which is the failure this
 * screen exists to prevent, not a nicety. The quote is sliced server-side; the offsets index
 * into the effective transcript and only one place should know that rule.
 */
export default function ReviewScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const fg = COLORS[scheme].foreground;

  const { scrollModifier, headerTitle } = useCollapsingTitle('Review');

  const proposals = usePendingProposals();
  const decide = useDecideProposal();

  const rows = proposals.data ?? [];

  return (
    <>
      <Stack.Screen options={{ title: 'Review', headerTitle }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[...(scrollModifier ? [scrollModifier] : []), listStyle('insetGrouped')]}>
          <Section
            modifiers={[listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]}
            footer={
              rows.length > 0 ? (
                <UIText>
                  Nothing here becomes real until you accept it. Rejections are kept, so the same
                  thing is not offered twice.
                </UIText>
              ) : undefined
            }>
            {rows.length === 0 && !proposals.isError ? (
              <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 })]}>
                {proposals.isLoading ? 'Loading…' : 'Nothing waiting on you.'}
              </UIText>
            ) : null}

            {rows.map((p) => (
              <VStack key={p.id} alignment="leading" spacing={6}>
                <UIText modifiers={[foregroundStyle(fg), font({ size: 16, weight: 'semibold' })]}>
                  {p.summary}
                </UIText>
                {evidenceLine(p) ? (
                  <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 })]}>
                    {evidenceLine(p)}
                  </UIText>
                ) : null}
                <HStack spacing={16} modifiers={[contentShape(shapes.rectangle())]}>
                  <Button
                    onPress={() =>
                      decide.mutate({ id: p.id, decision: 'accept', origin: p.storage })
                    }
                    modifiers={[buttonStyle('plain')]}>
                    <UIText
                      modifiers={[foregroundStyle(BLUE), font({ size: 15, weight: 'semibold' })]}>
                      {p.kind === 'task' ? 'Add to Tasks' : 'Yes, link it'}
                    </UIText>
                  </Button>
                  <Button
                    onPress={() =>
                      decide.mutate({ id: p.id, decision: 'reject', origin: p.storage })
                    }
                    modifiers={[buttonStyle('plain')]}>
                    <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 })]}>No</UIText>
                  </Button>
                  <Spacer />
                </HStack>
              </VStack>
            ))}
          </Section>

          {decide.isError ? (
            <Section>
              <UIText modifiers={[foregroundStyle(RED)]}>{decide.error.message}</UIText>
            </Section>
          ) : null}
          {proposals.isError ? (
            <Section>
              {/* Never `?? []` a failure into an empty state — "nothing waiting on you" is a
                  lie that hides a queue someone needs to see. */}
              <UIText modifiers={[foregroundStyle(RED), font({ size: 14 })]}>
                {"Couldn't load what's waiting for you."}
              </UIText>
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
