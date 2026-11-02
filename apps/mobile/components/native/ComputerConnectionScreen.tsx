import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { Stack, type Href } from 'expo-router';
import {
  Host,
  List,
  Section,
  Text,
  Button,
  Image,
  HStack,
  VStack,
  Spacer,
  Picker,
  Toggle,
  ProgressView,
  DisclosureGroup,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  buttonStyle,
  contentShape,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelsHidden,
  lineLimit,
  listSectionMargins,
  listStyle,
  padding,
  pickerStyle,
  shapes,
  tag,
  textSelection,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { LARGE_TITLE_CONTENT_GAP, LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { HeaderGlassButton } from './HeaderGlassButton';
import { useComputerSpeech } from './ComputerSpeechSettings';
import {
  FALLBACK_FOOTER,
  FALLBACK_LABEL,
  MODELS_FOOTER,
  PROVIDERS,
  READ_ONLY_DETAIL,
  SETUP_COMMAND,
  SETUP_INTRO,
  SETUP_REQUIREMENTS,
  STALE_PROVIDERS,
  openSetupGuide,
  providerLabel,
  providerSummary,
  roleValue,
  useComputerConnection,
} from './computerConnection';

type SymbolName = React.ComponentProps<typeof Image>['systemName'];

const MUTED = '#8E8E93';

/**
 * The same grouped-list row as Settings: tinted icon, primary label, chevron. `contentShape` makes
 * the whole row tappable rather than only the parts that draw. `external` swaps the chevron for
 * an arrow when the row leaves the app.
 */
function NavRow({
  systemImage,
  label,
  detail,
  accent,
  chevron,
  external = false,
  onPress,
}: {
  systemImage: SymbolName;
  label: string;
  detail?: string;
  accent: string;
  chevron: string;
  external?: boolean;
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        <Image
          systemName={systemImage}
          size={17}
          color={accent}
          modifiers={[frame({ width: 26, alignment: 'center' })]}
        />
        <Text>{label}</Text>
        <Spacer />
        {detail ? <Text modifiers={[foregroundStyle(MUTED), lineLimit(1)]}>{detail}</Text> : null}
        <Image
          systemName={external ? 'arrow.up.right' : 'chevron.right'}
          size={13}
          color={chevron}
        />
      </HStack>
    </Button>
  );
}

/** An action in the accent colour, for rows that do something rather than go somewhere. */
function ActionRow({
  label,
  systemImage,
  accent,
  onPress,
  busy = false,
}: {
  label: string;
  systemImage?: SymbolName;
  accent: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain'), disabled(busy)]}>
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        {systemImage ? (
          <Image
            systemName={systemImage}
            size={17}
            color={accent}
            modifiers={[frame({ width: 26, alignment: 'center' })]}
          />
        ) : null}
        <Text modifiers={[foregroundStyle(busy ? MUTED : accent)]}>{label}</Text>
        <Spacer />
        {busy ? <ProgressView /> : null}
      </HStack>
    </Button>
  );
}

/** Label on the left, value on the right, for facts that aren't settings. */
function ValueRow({
  label,
  value,
  color = MUTED,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <HStack>
      <Text>{label}</Text>
      <Spacer />
      <Text modifiers={[foregroundStyle(color), textSelection(true)]}>{value}</Text>
    </HStack>
  );
}

export function ComputerConnectionScreen({ settings = false }: { settings?: boolean }) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const chevron = scheme === 'dark' ? '#5B5B5F' : '#C7C7CC';
  const green = scheme === 'dark' ? '#30D158' : '#34C759';
  const orange = scheme === 'dark' ? '#FF9F0A' : '#FF9500';
  const tile = scheme === 'dark' ? '#2C2C2E' : '#E5E5EA';
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const {
    router,
    presence,
    configAvailability,
    modelAvailability,
    checking,
    retrying,
    hasComputer,
    neverPaired,
    connected,
    phoneOnline,
    phoneOffline,
    connectionLabel,
    connectionAttention,
    title,
    summary,
    primary,
    close,
    refreshProvider,
    retryConnection,
    providerRoles,
    providersFooter,
    usedFor,
    switchedJobs,
    backgroundFallback,
    setBackgroundFallback,
    phoneStatus,
    accountServices,
    aiConnection,
    lastSeen,
  } = useComputerConnection();
  const speech = useComputerSpeech();
  const [showSetup, setShowSetup] = React.useState(false);
  const [showDetails, setShowDetails] = React.useState(false);
  const [showUsedFor, setShowUsedFor] = React.useState(false);

  const statusColor = connected ? green : connectionAttention ? orange : MUTED;
  const phoneColor = phoneOnline ? green : phoneOffline ? orange : MUTED;

  return (
    <>
      <Stack.Screen
        options={{
          ...LARGE_TITLE_SCREEN_OPTIONS,
          title: settings ? 'Computer settings' : 'Your computer',
          // Only when there is no back button: onboarding can land here with nothing behind it.
          headerRight: router.canGoBack()
            ? undefined
            : () => (
                <HeaderGlassButton
                  systemImage="xmark"
                  onPress={close}
                  accessibilityLabel="Close computer screen"
                />
              ),
        }}
      />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[listStyle('insetGrouped'), padding({ horizontal: gutter })]}>
          <Section
            footer={
              <Text>
                {phoneOffline
                  ? `${summary} Check your phone’s network connection, then try again.`
                  : summary}
              </Text>
            }
            modifiers={[listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]}>
            <HStack spacing={14} modifiers={[padding({ vertical: 4 })]}>
              <Image
                systemName="laptopcomputer"
                size={26}
                color={accent}
                modifiers={[
                  frame({ width: 54, height: 54 }),
                  background(tile, shapes.roundedRectangle({ cornerRadius: 14 })),
                ]}
              />
              <VStack alignment="leading" spacing={3}>
                <Text
                  modifiers={[
                    font({ size: 19, weight: 'semibold' }),
                    lineLimit(1),
                    textSelection(true),
                  ]}>
                  {title}
                </Text>
                <Text
                  modifiers={[
                    font({ size: 14 }),
                    foregroundStyle(neverPaired ? MUTED : statusColor),
                  ]}>
                  {neverPaired ? 'A computer is optional' : connectionLabel}
                </Text>
              </VStack>
              <Spacer />
            </HStack>
            {primary ? (
              <ActionRow label={primary.label} accent={accent} onPress={primary.onPress} />
            ) : null}
            <DisclosureGroup
              isExpanded={showDetails || phoneOffline}
              onIsExpandedChange={setShowDetails}>
              <DisclosureGroup.Label>
                <HStack spacing={12}>
                  <Image
                    systemName="antenna.radiowaves.left.and.right"
                    size={17}
                    color={accent}
                    modifiers={[frame({ width: 26, alignment: 'center' })]}
                  />
                  <Text>Connection</Text>
                  <Spacer />
                  <Text modifiers={[foregroundStyle(phoneColor), lineLimit(1)]}>{phoneStatus}</Text>
                </HStack>
              </DisclosureGroup.Label>
              <ValueRow label="Account services" value={accountServices} />
              <ValueRow label="AI connection" value={aiConnection} />
              {lastSeen ? <ValueRow label="Computer last seen" value={lastSeen} /> : null}
              <ActionRow
                label={retrying ? 'Checking…' : 'Retry connection'}
                accent={accent}
                busy={retrying}
                onPress={() => void retryConnection()}
              />
            </DisclosureGroup>
          </Section>

          {presence?.runtime ? (
            <Section
              title="AI providers"
              footer={
                <Text>{connected ? providersFooter : `${STALE_PROVIDERS} ${providersFooter}`}</Text>
              }>
              {PROVIDERS.map((provider) => {
                const health = presence.runtime!.providers[provider];
                const label = providerLabel(provider);
                const status = providerSummary(health);
                const canCheck = modelAvailability.canSend && checking === null;
                return (
                  <HStack key={provider} spacing={12} modifiers={[padding({ vertical: 2 })]}>
                    <Image
                      systemName={provider === 'claude' ? 'sparkles' : 'terminal'}
                      size={17}
                      color={accent}
                      modifiers={[frame({ width: 26, alignment: 'center' })]}
                    />
                    <VStack alignment="leading" spacing={3}>
                      <Text>{label}</Text>
                      <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                        {providerRoles(provider)}
                      </Text>
                      {status.detail ? (
                        <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                          {status.detail}
                        </Text>
                      ) : null}
                    </VStack>
                    <Spacer />
                    <Text
                      modifiers={[
                        font({ size: 15 }),
                        foregroundStyle(status.attention ? orange : MUTED),
                      ]}>
                      {status.label}
                    </Text>
                    {checking === provider ? (
                      <ProgressView />
                    ) : (
                      <Button
                        onPress={() => void refreshProvider(provider)}
                        modifiers={[
                          buttonStyle('borderless'),
                          disabled(!canCheck),
                          accessibilityLabel(`Check ${label} sign-in`),
                        ]}>
                        <Image
                          systemName="arrow.clockwise"
                          size={15}
                          color={canCheck ? accent : chevron}
                          modifiers={[
                            frame({ width: 32, height: 44 }),
                            contentShape(shapes.rectangle()),
                          ]}
                        />
                      </Button>
                    )}
                  </HStack>
                );
              })}
            </Section>
          ) : null}

          {presence?.runtime && usedFor ? (
            <Section footer={<Text>{FALLBACK_FOOTER}</Text>}>
              <DisclosureGroup
                isExpanded={showUsedFor || switchedJobs > 0}
                onIsExpandedChange={setShowUsedFor}>
                <DisclosureGroup.Label>
                  <HStack spacing={12}>
                    <Image
                      systemName="list.bullet"
                      size={17}
                      color={accent}
                      modifiers={[frame({ width: 26, alignment: 'center' })]}
                    />
                    <Text>What uses which AI</Text>
                    <Spacer />
                    {switchedJobs > 0 ? (
                      <Text modifiers={[foregroundStyle(orange), lineLimit(1)]}>
                        {`${switchedJobs} switched`}
                      </Text>
                    ) : null}
                  </HStack>
                </DisclosureGroup.Label>
                {usedFor.map((role) => (
                  <ValueRow
                    key={role.id}
                    label={role.label}
                    value={roleValue(role)}
                    color={role.fallback ? orange : MUTED}
                  />
                ))}
              </DisclosureGroup>
              <HStack spacing={12}>
                <Image
                  systemName="arrow.left.arrow.right"
                  size={17}
                  color={accent}
                  modifiers={[frame({ width: 26, alignment: 'center' })]}
                />
                <Text>{FALLBACK_LABEL}</Text>
                <Spacer />
                <Toggle
                  isOn={backgroundFallback}
                  onIsOnChange={setBackgroundFallback}
                  modifiers={[labelsHidden(), disabled(!configAvailability.canSend)]}
                />
              </HStack>
            </Section>
          ) : null}

          {presence?.runtime ? (
            <Section footer={<Text>{MODELS_FOOTER}</Text>}>
              <NavRow
                systemImage="bubble.left"
                label="Chat model & effort"
                accent={accent}
                chevron={chevron}
                onPress={() => useModelSheetStore.getState().open('chat')}
              />
              <NavRow
                systemImage="chevron.left.forwardslash.chevron.right"
                label="Coding model & effort"
                accent={accent}
                chevron={chevron}
                onPress={() => useModelSheetStore.getState().open('code')}
              />
            </Section>
          ) : null}

          {settings && presence?.runtime && speech.speech ? (
            <Section
              title="Speech recognition"
              footer={speech.footer ? <Text>{speech.footer}</Text> : undefined}>
              <Picker
                label="Model"
                selection={speech.sttModel ?? ''}
                onSelectionChange={(id: string) => speech.choose(id)}
                modifiers={[
                  pickerStyle('menu'),
                  disabled(speech.saving || !speech.availability.canSend),
                ]}>
                {speech.speech.models.map((model) => (
                  <Text key={model.id} modifiers={[tag(model.id)]}>
                    {model.label}
                  </Text>
                ))}
                {!speech.selected ? (
                  <Text modifiers={[tag(speech.sttModel ?? '')]}>Choose a model</Text>
                ) : null}
              </Picker>
            </Section>
          ) : null}

          {presence?.readOnly ? (
            <Section footer={<Text>{READ_ONLY_DETAIL}</Text>}>
              <ActionRow
                label="Use on this phone"
                systemImage="iphone"
                accent={accent}
                onPress={() => getSharedRoomClient()?.useHere()}
              />
            </Section>
          ) : null}

          <Section>
            <NavRow
              systemImage="clock.arrow.circlepath"
              label="Automations"
              accent={accent}
              chevron={chevron}
              onPress={() => router.push('/automations' as Href)}
            />
            {!settings && configAvailability.canSend ? (
              <NavRow
                systemImage="gearshape"
                label="Computer settings"
                accent={accent}
                chevron={chevron}
                onPress={() => router.push('/lucid-daemon')}
              />
            ) : null}
            {!neverPaired ? (
              <ActionRow
                label={
                  showSetup
                    ? 'Hide setup instructions'
                    : hasComputer
                      ? 'Connect another computer'
                      : 'Connect a computer'
                }
                systemImage={showSetup ? 'minus' : 'plus'}
                accent={accent}
                onPress={() => setShowSetup(!showSetup)}
              />
            ) : null}
          </Section>

          {neverPaired || showSetup ? (
            <Section title="Connect your computer" footer={<Text>{SETUP_REQUIREMENTS}</Text>}>
              <Text modifiers={[padding({ vertical: 4 })]}>{SETUP_INTRO}</Text>
              <Text
                modifiers={[
                  font({ design: 'monospaced', size: 13 }),
                  textSelection(true),
                  padding({ vertical: 4 }),
                ]}>
                {SETUP_COMMAND}
              </Text>
              <NavRow
                systemImage="book"
                label="Open setup guide"
                accent={accent}
                chevron={chevron}
                external
                onPress={openSetupGuide}
              />
              <NavRow
                systemImage="key.fill"
                label="Account API key"
                accent={accent}
                chevron={chevron}
                onPress={() => router.push('/api-key')}
              />
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
