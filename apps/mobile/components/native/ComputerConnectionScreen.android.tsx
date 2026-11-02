import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { Stack, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  History,
  Laptop,
  List,
  MessageCircle,
  Plus,
  RefreshCw,
  Settings2,
  Smartphone,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { SURFACES } from '@/lib/androidTheme';
import { ComputerSpeechSettings } from './ComputerSpeechSettings';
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

/**
 * Android twin of the computer screen: the same sections as iOS, drawn as Material cards on the
 * app's neutral Android palette. Status keeps its green and amber, since those carry meaning.
 */
export function ComputerConnectionScreen({ settings = false }: { settings?: boolean }) {
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const s = SURFACES[dark ? 'dark' : 'light'];
  const c = {
    good: dark ? '#83D8AC' : '#24734A',
    goodBg: dark ? '#183128' : '#E6F5ED',
    warning: dark ? '#F0C17A' : '#946014',
    warningBg: dark ? '#342A1D' : '#FFF3DD',
  };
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
  const [showSetup, setShowSetup] = React.useState(false);
  const [showDetails, setShowDetails] = React.useState(false);
  const [showUsedFor, setShowUsedFor] = React.useState(false);

  const card = {
    backgroundColor: s.card,
    borderRadius: 22,
  };
  const mutedText = { color: s.muted, fontSize: 14, lineHeight: 20 };
  const pill = (label: string, good = false, attention = false) => (
    <View
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 20,
        backgroundColor: good ? c.goodBg : attention ? c.warningBg : s.cardRaised,
      }}>
      {good ? <Check size={12} color={c.good} strokeWidth={2.5} /> : null}
      <Text
        style={{
          color: good ? c.good : attention ? c.warning : s.muted,
          fontSize: 12,
          fontWeight: '600',
        }}>
        {label}
      </Text>
    </View>
  );
  const row = (label: string, icon: React.ReactNode, onPress: () => void, detail?: string) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      android_ripple={{ color: '#8E8E9333' }}
      style={{
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
      }}>
      {icon}
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: s.foreground, fontSize: 16 }}>{label}</Text>
        {detail ? <Text style={mutedText}>{detail}</Text> : null}
      </View>
      <ChevronRight size={17} color={s.muted} />
    </Pressable>
  );
  const separator = (
    <View style={{ height: 1, backgroundColor: s.separator, marginHorizontal: 16 }} />
  );
  const heading = (text: string) => (
    <Text style={{ color: s.muted, fontSize: 16, fontWeight: '600', marginLeft: 4 }}>{text}</Text>
  );

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: s.background }}
      contentContainerStyle={{
        padding: 16,
        paddingBottom: insets.bottom + 28,
        gap: 24,
        maxWidth: READABLE_CONTENT_WIDTH,
        width: '100%',
        alignSelf: 'center',
      }}>
      <Stack.Screen
        options={{
          title: settings ? 'Computer settings' : 'Your computer',
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close computer screen"
              onPress={close}
              hitSlop={4}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <X size={21} color={s.foreground} />
            </Pressable>
          ),
        }}
      />

      <View style={{ ...card, overflow: 'hidden' }}>
        <View style={{ padding: 20, gap: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <View
              style={{
                width: 56,
                height: 56,
                borderRadius: 18,
                backgroundColor: s.cardRaised,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Laptop size={28} color={s.foreground} strokeWidth={1.5} />
            </View>
            <View style={{ flex: 1, gap: 9 }}>
              <Text selectable style={{ color: s.foreground, fontSize: 22, fontWeight: '600' }}>
                {title}
              </Text>
              {!neverPaired ? (
                pill(connectionLabel, connected, connectionAttention)
              ) : (
                <Text style={mutedText}>A computer is optional</Text>
              )}
            </View>
          </View>
          <Text selectable style={{ ...mutedText, fontSize: 15, lineHeight: 22 }}>
            {summary}
          </Text>
          {primary ? (
            <Pressable
              accessibilityRole="button"
              onPress={primary.onPress}
              android_ripple={{ color: '#8E8E9355' }}
              style={{
                backgroundColor: s.accent,
                borderRadius: 100,
                minHeight: 48,
                padding: 13,
                flexDirection: 'row',
                justifyContent: 'center',
                alignItems: 'center',
                gap: 8,
                overflow: 'hidden',
              }}>
              <Text style={{ color: s.background, fontSize: 16, fontWeight: '600' }}>
                {primary.label}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {separator}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showDetails }}
          onPress={() => setShowDetails(!showDetails)}
          android_ripple={{ color: '#8E8E9333' }}
          style={{
            minHeight: 64,
            padding: 16,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
          }}>
          <Smartphone size={20} color={s.muted} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ color: s.foreground, fontSize: 16 }}>Connection details</Text>
            <Text
              style={{
                ...mutedText,
                color: phoneOnline ? c.good : phoneOffline ? c.warning : s.muted,
              }}>
              {phoneStatus}
            </Text>
          </View>
          {showDetails ? (
            <ChevronDown size={18} color={s.muted} />
          ) : (
            <ChevronRight size={18} color={s.muted} />
          )}
        </Pressable>
        {showDetails || phoneOffline ? (
          <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>
            <Text selectable style={mutedText}>
              Account services · {accountServices}
            </Text>
            <Text selectable style={mutedText}>
              AI connection · {aiConnection}
            </Text>
            {lastSeen ? (
              <Text selectable style={mutedText}>
                Computer last seen {lastSeen}
              </Text>
            ) : null}
            {phoneOffline ? (
              <Text style={mutedText}>Check your phone’s network connection, then try again.</Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: retrying, busy: retrying }}
              disabled={retrying}
              onPress={() => {
                void retryConnection();
              }}
              style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: s.accent, fontSize: 15, fontWeight: '600' }}>
                {retrying ? 'Checking…' : 'Retry connection'}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {presence?.runtime ? (
        <View style={{ gap: 10 }}>
          {heading('AI providers')}
          {!connected ? (
            <Text style={{ ...mutedText, marginLeft: 4 }}>{STALE_PROVIDERS}</Text>
          ) : null}
          <View style={card}>
            {PROVIDERS.map((provider, index) => {
              const health = presence.runtime!.providers[provider];
              const label = providerLabel(provider);
              const summary = providerSummary(health);
              return (
                <React.Fragment key={provider}>
                  {index > 0 ? separator : null}
                  <View style={{ padding: 16, gap: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 13,
                          backgroundColor: s.cardRaised,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        {provider === 'claude' ? (
                          <Sparkles size={21} color={s.foreground} />
                        ) : (
                          <Terminal size={21} color={s.foreground} />
                        )}
                      </View>
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={{ color: s.foreground, fontSize: 17, fontWeight: '600' }}>
                          {label}
                        </Text>
                        <Text style={mutedText}>{providerRoles(provider)}</Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Check ${label} sign-in`}
                        accessibilityState={{
                          disabled: !modelAvailability.canSend || checking !== null,
                          busy: checking === provider,
                        }}
                        disabled={!modelAvailability.canSend || checking !== null}
                        onPress={() => {
                          void refreshProvider(provider);
                        }}
                        style={{
                          width: 44,
                          height: 44,
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: !modelAvailability.canSend ? 0.35 : 1,
                        }}>
                        {checking === provider ? (
                          <ActivityIndicator color={s.accent} />
                        ) : (
                          <RefreshCw size={18} color={s.muted} />
                        )}
                      </Pressable>
                    </View>
                    <View style={{ marginLeft: 52, gap: 8 }}>
                      {pill(
                        summary.label,
                        connected && summary.label === 'Signed in',
                        summary.attention
                      )}
                      {summary.detail ? (
                        <Text selectable style={mutedText}>
                          {summary.detail}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                </React.Fragment>
              );
            })}
          </View>
          <Text style={{ ...mutedText, paddingHorizontal: 4, fontSize: 12, lineHeight: 18 }}>
            {providersFooter}
          </Text>
          {usedFor ? (
            <>
              <View style={card}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showUsedFor || switchedJobs > 0 }}
                  onPress={() => setShowUsedFor(!showUsedFor)}
                  android_ripple={{ color: '#8E8E9333' }}
                  style={{
                    minHeight: 56,
                    padding: 16,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                  }}>
                  <List size={20} color={s.foreground} />
                  <Text style={{ flex: 1, color: s.foreground, fontSize: 16 }}>
                    What uses which AI
                  </Text>
                  {switchedJobs > 0 ? (
                    <Text style={{ ...mutedText, color: c.warning }}>{switchedJobs} switched</Text>
                  ) : null}
                  {showUsedFor || switchedJobs > 0 ? (
                    <ChevronDown size={18} color={s.muted} />
                  ) : (
                    <ChevronRight size={18} color={s.muted} />
                  )}
                </Pressable>
                {showUsedFor || switchedJobs > 0 ? (
                  <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>
                    {usedFor.map((role) => (
                      <View
                        key={role.id}
                        style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
                        <Text style={{ color: s.foreground, fontSize: 15 }}>{role.label}</Text>
                        <Text
                          selectable
                          style={{
                            ...mutedText,
                            flexShrink: 1,
                            textAlign: 'right',
                            color: role.fallback ? c.warning : s.muted,
                          }}>
                          {roleValue(role)}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {separator}
                <View
                  style={{
                    minHeight: 56,
                    paddingHorizontal: 16,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                  }}>
                  <Text style={{ flex: 1, color: s.foreground, fontSize: 16 }}>
                    {FALLBACK_LABEL}
                  </Text>
                  <Switch
                    accessibilityLabel={FALLBACK_LABEL}
                    value={backgroundFallback}
                    disabled={!configAvailability.canSend}
                    onValueChange={setBackgroundFallback}
                    trackColor={{ true: s.accent, false: s.outline }}
                    thumbColor={backgroundFallback ? s.card : s.background}
                  />
                </View>
              </View>
              <Text style={{ ...mutedText, paddingHorizontal: 4, fontSize: 12, lineHeight: 18 }}>
                {FALLBACK_FOOTER}
              </Text>
            </>
          ) : null}
          <View style={card}>
            {row('Chat model & effort', <MessageCircle size={20} color={s.foreground} />, () =>
              useModelSheetStore.getState().open('chat')
            )}
            {separator}
            {row('Coding model & effort', <Code2 size={20} color={s.foreground} />, () =>
              useModelSheetStore.getState().open('code')
            )}
          </View>
          <Text style={{ ...mutedText, paddingHorizontal: 4, fontSize: 12, lineHeight: 18 }}>
            {MODELS_FOOTER}
          </Text>
          {settings ? <ComputerSpeechSettings /> : null}
        </View>
      ) : null}

      {presence?.readOnly ? (
        <View style={card}>
          {row(
            'Use on this phone',
            <Smartphone size={20} color={s.foreground} />,
            () => getSharedRoomClient()?.useHere(),
            READ_ONLY_DETAIL
          )}
        </View>
      ) : null}

      <View style={card}>
        {row('Automations', <History size={20} color={s.muted} />, () =>
          router.push('/automations' as Href)
        )}
        {!settings && configAvailability.canSend ? (
          <>
            {separator}
            {row('Computer settings', <Settings2 size={20} color={s.muted} />, () =>
              router.push('/lucid-daemon')
            )}
          </>
        ) : null}
        {!neverPaired ? (
          <>
            {separator}
            {row(
              showSetup
                ? 'Hide setup instructions'
                : hasComputer
                  ? 'Connect another computer'
                  : 'Connect a computer',
              <Plus size={20} color={s.muted} />,
              () => setShowSetup(!showSetup)
            )}
          </>
        ) : null}
      </View>

      {(neverPaired || showSetup) && (
        <View style={{ ...card, padding: 20, gap: 16 }}>
          <Text style={{ color: s.foreground, fontSize: 18, fontWeight: '600' }}>
            Connect your computer
          </Text>
          <Text style={mutedText}>{SETUP_INTRO}</Text>
          <Text
            selectable
            style={{
              color: s.foreground,
              fontFamily: 'monospace',
              fontSize: 13,
              lineHeight: 22,
              padding: 14,
              backgroundColor: s.background,
              borderRadius: 12,
            }}>
            {SETUP_COMMAND}
          </Text>
          <Text style={mutedText}>{SETUP_REQUIREMENTS}</Text>
          {row('Open setup guide', <ArrowUpRight size={20} color={s.foreground} />, openSetupGuide)}
          {row('Account API key', <Settings2 size={20} color={s.foreground} />, () =>
            router.push('/api-key')
          )}
        </View>
      )}
    </ScrollView>
  );
}
