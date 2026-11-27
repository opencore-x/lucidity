import { useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { Host, TextInput, useNativeState } from '@expo/ui';
import { Column } from '@expo/ui/jetpack-compose';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import { useProviderAccounts } from '@/hooks/useProviderAccounts';
import { assignProviderAccount, type ProviderAccount, type ProviderAccountsView, type ProviderAccountCommand } from '@lucidity/shared';

type Send = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;
function Action({ label, onPress, enabled = true }: { label: string; onPress: () => void; enabled?: boolean }) {
  const { colorScheme } = useColorScheme();
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !enabled }} disabled={!enabled} onPress={onPress} style={{ minHeight: 48, paddingVertical: 12, opacity: enabled ? 1 : .45 }}><Text style={{ color: SURFACES[colorScheme].foreground, fontSize: 16 }}>{label}</Text></Pressable>;
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  const { colorScheme } = useColorScheme(); const s = SURFACES[colorScheme];
  return <View style={{ backgroundColor: s.card, padding: 16, borderRadius: 16, gap: 8 }}><Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: s.foreground }}>{title}</Text>{children}</View>;
}
function LabelEditor({ account, send, writable }: { account: ProviderAccount; send: Send; writable: boolean }) {
  const label = useNativeState(account.label); const { colorScheme } = useColorScheme();
  return <><Host matchContents={{ vertical: true }} colorScheme={colorScheme} style={{ width: '100%' }}><Column><TextInput value={label} maxLength={60} editable={writable} placeholder="Account label" textStyle={{ color: SURFACES[colorScheme].foreground, fontSize: 17 }} /></Column></Host><Action label="Save label" enabled={writable} onPress={() => void send({ action: 'rename', provider: account.provider, accountId: account.id, label: label.value })} /></>;
}
function AddAccount({ provider, view, send, writable, close }: { provider: 'claude' | 'codex'; view: ProviderAccountsView; send: Send; writable: boolean; close: () => void }) {
  const label = useNativeState(''), directory = useNativeState(''); const [existing, setExisting] = useState(false);
  const { colorScheme } = useColorScheme(); const textStyle = { color: SURFACES[colorScheme].foreground, fontSize: 17 };
  return <Card title="Add account">
    <Host matchContents={{ vertical: true }} colorScheme={colorScheme} style={{ width: '100%' }}><Column>
      <TextInput value={label} maxLength={60} editable={writable} placeholder="Label: Work, Personal, Client A" textStyle={textStyle} />
      {existing && <TextInput value={directory} editable={writable} placeholder="Profile folder on paired computer" textStyle={textStyle} />}
    </Column></Host>
    <Action label={existing ? 'Use a new sign-in instead' : 'Connect an existing profile folder'} enabled={writable} onPress={() => setExisting(!existing)} />
    <Text style={textStyle}>{existing ? 'Use the absolute folder path on your paired computer.' : provider === 'claude' ? 'Finish Claude sign-in in the browser on your paired computer.' : 'OpenAI sign-in uses a code you can enter on this phone.'}</Text>
    <Action label={existing ? 'Connect profile' : 'Continue to sign-in'} enabled={writable} onPress={() => void (async () => {
      const result = await send({ action: 'add', provider, label: label.value, ...(existing ? { directory: directory.value } : {}) });
      const added = result?.accounts.find(a => a.provider === provider && !view.accounts.some(old => old.provider === provider && old.id === a.id));
      if (added) { close(); await send({ action: existing ? 'check' : 'login', provider, accountId: added.id }); }
    })()} />
    <Action label="Cancel" onPress={close} />
  </Card>;
}
function Assignment({ view, send, writable }: { view: ProviderAccountsView; send: Send; writable: boolean }) {
  const target = useNativeState(''); const [scope, setScope] = useState<'organization' | 'repository'>('organization');
  const [selected, setSelected] = useState('codex:current'); const { colorScheme } = useColorScheme();
  return <Card title="Add assignment">
    <Action label={scope === 'organization' ? 'Applies to an organization · change' : 'Applies to one repository · change'} enabled={writable} onPress={() => setScope(scope === 'organization' ? 'repository' : 'organization')} />
    <Host matchContents={{ vertical: true }} colorScheme={colorScheme} style={{ width: '100%' }}><Column><TextInput value={target} editable={writable} placeholder={scope === 'organization' ? 'github.com/flowbi' : 'github.com/flowbi/app'} textStyle={{ color: SURFACES[colorScheme].foreground, fontSize: 17 }} /></Column></Host>
    {view.accounts.map(account => <Action key={`${account.provider}:${account.id}`} label={`${selected === `${account.provider}:${account.id}` ? '✓ ' : ''}${account.provider} / ${account.label}`} enabled={writable} onPress={() => setSelected(`${account.provider}:${account.id}`)} />)}
    <Action label="Save assignment" enabled={writable} onPress={() => { const [provider, accountId] = selected.split(':'); try { void send(assignProviderAccount(view, { scope, target: target.value, provider: provider as 'claude' | 'codex', accountId: accountId! })); } catch (cause) { Alert.alert('Check the assignment', cause instanceof Error ? cause.message : 'Enter a valid Git organization or repository.'); } }} />
  </Card>;
}
export function ProviderAccountsScreen() {
  const { view, send, writable, connected, busy, error, detail } = useProviderAccounts();
  const { colorScheme } = useColorScheme(); const s = SURFACES[colorScheme], insets = useSafeAreaInsets();
  const [provider, setProvider] = useState<'claude' | 'codex'>('codex'), [adding, setAdding] = useState(false);
  const body = { color: s.muted, fontSize: 15, lineHeight: 21 };
  return <><Stack.Screen options={{ title: 'AI accounts' }} /><ScrollView style={{ flex: 1, backgroundColor: s.background }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 16 }} keyboardShouldPersistTaps="handled">
    <Card title={provider === 'claude' ? 'Claude' : 'Codex'}><Action label={provider === 'codex' ? 'Show Claude accounts' : 'Show Codex accounts'} onPress={() => { setProvider(provider === 'codex' ? 'claude' : 'codex'); setAdding(false); }} /><Text accessibilityLiveRegion="polite" style={body}>{error || (!connected ? detail : 'Accounts and sign-in stay on your paired computer.')}</Text><Action label={busy ? 'Loading…' : 'Refresh accounts'} enabled={connected && !busy} onPress={() => void send({ action: 'list' })} /></Card>
    {view && <>
      {view.accounts.filter(a => a.provider === provider).map(account => <Card key={`${account.provider}:${account.id}`} title={account.label}>
        <Text style={body}>{account.identity ?? 'Identity not checked'} · {account.status === 'signed-in' ? 'Signed in' : account.status === 'sign-in-needed' ? 'Sign-in needed' : 'Not checked'}</Text>
        <LabelEditor key={account.label} account={account} send={send} writable={writable} />
        <Action label={view.routing.defaults[provider] === account.id ? 'Default account' : 'Use as default'} enabled={writable && view.routing.defaults[provider] !== account.id} onPress={() => void send({ action: 'route', revision: view.revision, routing: { ...view.routing, defaults: { ...view.routing.defaults, [provider]: account.id } } })} />
        <Action label="Check sign-in" enabled={writable} onPress={() => void send({ action: 'check', provider, accountId: account.id })} />
        {account.id !== 'current' && <><Action label="Sign in" enabled={writable} onPress={() => void send({ action: 'login', provider, accountId: account.id })} /><Action label="Disconnect" enabled={writable} onPress={() => Alert.alert('Disconnect profile?', 'Native credentials and history stay on your computer.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Disconnect', style: 'destructive', onPress: () => void send({ action: 'remove', provider, accountId: account.id }) }])} /></>}
      </Card>)}
      <Action label="Add account" enabled={writable} onPress={() => setAdding(true)} />
      {adding && <AddAccount provider={provider} view={view} send={send} writable={writable} close={() => setAdding(false)} />}
      {view.logins.map(login => <Card key={login.id} title="Sign-in"><Text style={body}>{login.message}</Text>{login.code && <Text selectable style={body}>Code: {login.code}</Text>}{login.url && <Action label="Open provider sign-in" onPress={() => void Linking.openURL(login.url!).catch(() => Alert.alert('Could not open sign-in'))} />}{login.state === 'waiting' && <Action label="Cancel sign-in" enabled={writable} onPress={() => void send({ action: 'cancel', loginId: login.id })} />}</Card>)}
      <Card title="Organization assignments"><Text style={body}>Repository overrides win over organization assignments, then the default applies. Assigned work pauses if its account is unavailable. No automatic switch to personal accounts.</Text>{!view.routing.rules.length && <Text style={body}>No assignments yet</Text>}{view.routing.rules.map((rule, index) => <Action key={`${rule.provider}:${rule.target}`} label={`${rule.target} → ${rule.provider} / ${view.accounts.find(a => a.provider === rule.provider && a.id === rule.accountId)?.label} · Remove`} enabled={writable} onPress={() => Alert.alert('Remove assignment?', rule.target, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void send({ action: 'route', revision: view.revision, routing: { ...view.routing, rules: view.routing.rules.filter((_, i) => i !== index) } }) }])} />)}</Card>
      <Assignment view={view} send={send} writable={writable} />
    </>}
  </ScrollView></>;
}
