import { useComputerAvailability } from '@/stores/computerStore';
import {
  agentModelChoices,
  agentEffortChoices,
  agentModelDescription,
  findAgentModel,
} from '@/lib/agentModels';
import { useAgentModels } from '@/hooks/useAgentModels';
import * as React from 'react';
import {
  Host,
  BottomSheet,
  Group,
  VStack,
  HStack,
  Text,
  Image,
  Button,
  Spacer,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  font,
  foregroundStyle,
  buttonStyle,
  presentationDetents,
  presentationDragIndicator,
  disabled,
} from '@/lib/ui/modifiers';
import { effortLabel, type DaemonConfigView } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { useDaemonConfigStore, roleModel, roleEffort } from '@/stores/daemonConfigStore';

const MUTED_GRAY = '#8E8E93';

type Effort = DaemonConfigView['chatEffort'];

/** The sheet's title tells you which pair you're editing, so a single sheet serves both pills. */
const ROLE_TITLE = {
  chat: 'Chat & Voice model',
  code: 'Coding model',
} as const;

/** One selectable row: label + blurb on the left, a checkmark when it's the current value. */
function OptionRow({
  label,
  blurb,
  selected,
  accent,
  onPress,
}: {
  label: string;
  blurb: string;
  selected: boolean;
  accent: string;
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <HStack modifiers={[frame({ maxWidth: Infinity }), padding({ vertical: 6 })]}>
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ size: 17 })]}>{label}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED_GRAY)]}>{blurb}</Text>
        </VStack>
        <Spacer />
        {selected ? <Image systemName="checkmark" size={16} color={accent} /> : null}
      </HStack>
    </Button>
  );
}

/**
 * The composer model/effort picker — a native two-level BottomSheet mirroring the Claude iOS
 * app: "Select model" (level 0) with an "Effort" row that drills into the effort list (level 1,
 * stacked on top). Mounted once at the signed-in app root (like {@link GlobalTaskSheet}), driven
 * by {@link useModelSheetStore}, reading/writing the shared {@link useDaemonConfigStore} so the
 * pill and the Daemon Settings screen stay in sync. Selecting writes live (no restart).
 *
 * Canonical @expo/ui sheet pattern: each BottomSheet sits in its own zero-size absolute Host, the
 * content `Group` carries `frame({ maxWidth: Infinity })`, and the drilled-in effort sheet is
 * nested inside the model sheet's content (0-height anchor) so SwiftUI stacks it natively.
 */
export function GlobalModelSheet() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';

  const isPresented = useModelSheetStore((s) => s.isPresented);
  const level = useModelSheetStore((s) => s.level);
  const close = useModelSheetStore((s) => s.close);
  const onDismissed = useModelSheetStore((s) => s.onDismissed);
  const drillToEffort = useModelSheetStore((s) => s.drillToEffort);
  const back = useModelSheetStore((s) => s.back);
  const role = useModelSheetStore((s) => s.role);

  const config = useDaemonConfigStore((s) => s.config);
  const provider = config?.[`${role}Provider`] ?? 'claude';
  const availability = useComputerAvailability('models');
  const writable = useComputerAvailability('setConfig');
  const { models, error, loading, refresh } = useAgentModels(
    provider,
    isPresented && availability.canSend
  );
  const setProvider = useDaemonConfigStore((s) => s.setProvider);
  const setModel = useDaemonConfigStore((s) => s.setModel);
  const setEffort = useDaemonConfigStore((s) => s.setEffort);

  const currentModel = config ? roleModel(config, role) : undefined;
  const currentEffort: Effort | null = config ? roleEffort(config, role) : null;

  const choices = agentModelChoices(models, currentModel);
  const selectedModel = findAgentModel(models, currentModel ?? 'default');

  const groupModifiers = [
    frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
    padding({ top: 20, leading: 8, trailing: 8 }),
    presentationDetents(['medium', 'large']),
    presentationDragIndicator('visible'),
  ];

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(open) => {
          if (!open) close();
        }}
        onDismiss={onDismissed}>
        <Group modifiers={groupModifiers}>
          <VStack spacing={8} alignment="leading" modifiers={[padding({ horizontal: 8 })]}>
            <Text modifiers={[font({ size: 22, weight: 'bold' }), padding({ bottom: 8 })]}>
              {ROLE_TITLE[role]}
            </Text>
            {!availability.canSend ? (
              <Text>
                {availability.title}. {availability.detail}
              </Text>
            ) : null}
            <HStack spacing={20} modifiers={[disabled(!writable.canSend || !config)]}>
              <Button
                onPress={() => setProvider(role, 'claude')}
                label={provider === 'claude' ? '✓ Claude' : 'Claude'}
              />
              <Button
                onPress={() => setProvider(role, 'codex')}
                label={provider === 'codex' ? '✓ Codex' : 'Codex'}
              />
            </HStack>
            <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED_GRAY)]}>
              Defaults for new conversations. Open conversations keep their provider.
            </Text>
            {loading ? <Text>Loading models…</Text> : null}
            {error ? (
              <>
                <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED_GRAY)]}>{error}</Text>
                <Button onPress={refresh} label="Retry" />
              </>
            ) : null}
            {choices.map((m) => (
              <OptionRow
                key={m.id}
                label={m.label}
                blurb={agentModelDescription(m, models)}
                selected={m.id === currentModel}
                accent={accent}
                onPress={() => {
                  if (!writable.canSend || !config) return;
                  setModel(role, m.id, m);
                  close();
                }}
              />
            ))}
            {/* Drill-in row for effort — mirrors the reference's "Effort  Extra ›". */}
            <Button onPress={drillToEffort} modifiers={[buttonStyle('plain')]}>
              <HStack modifiers={[frame({ maxWidth: Infinity }), padding({ vertical: 10 })]}>
                <Text modifiers={[font({ size: 17 })]}>Effort</Text>
                <Spacer />
                <Text modifiers={[font({ size: 17 }), foregroundStyle(MUTED_GRAY)]}>
                  {effortLabel(currentEffort)}
                </Text>
                <Image systemName="chevron.right" size={13} color={MUTED_GRAY} />
              </HStack>
            </Button>

            {/* The effort sheet, stacked on top when drilled in (0-height anchor so it adds
                no layout here). Copies the task sheet's nested-BottomSheet recursion. */}
            <HStack modifiers={[frame({ height: 0 })]}>
              <BottomSheet
                isPresented={isPresented && level >= 1}
                onIsPresentedChange={(open) => {
                  if (!open) back();
                }}>
                <Group modifiers={groupModifiers}>
                  <VStack spacing={8} alignment="leading" modifiers={[padding({ horizontal: 8 })]}>
                    <Text modifiers={[font({ size: 22, weight: 'bold' }), padding({ bottom: 8 })]}>
                      Effort
                    </Text>
                    {agentEffortChoices(selectedModel, currentEffort ?? undefined).map((e) => (
                      <OptionRow
                        key={e.value}
                        label={e.label}
                        blurb={e.blurb}
                        selected={e.value === (currentEffort ?? 'auto')}
                        accent={accent}
                        onPress={() => {
                          if (!writable.canSend || !config) return;
                          setEffort(role, e.value);
                          back();
                        }}
                      />
                    ))}
                  </VStack>
                </Group>
              </BottomSheet>
            </HStack>
          </VStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}
