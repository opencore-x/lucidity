import { useState } from 'react';
import { Alert, Linking } from 'react-native';
import { Stack } from 'expo-router';
import { Host, List, Section, Text, Button, TextField, Picker, useNativeState } from '@expo/ui/swift-ui';
import { disabled, tag, listStyle, accessibilityLabel } from '@/lib/ui/modifiers';
import { useProviderAccounts } from '@/hooks/useProviderAccounts';
import { assignProviderAccount, type ProviderAccount, type ProviderAccountsView, type ProviderAccountCommand } from '@lucidity/shared';

type Send = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;
function AccountRow({ account, send, writable }: { account: ProviderAccount; send: Send; writable: boolean }) {
  const label = useNativeState(account.label);
  return <Section title={account.label} footer={<Text>{account.identity ?? 'Identity not checked'} · {account.status === 'signed-in' ? 'Signed in' : account.status === 'sign-in-needed' ? 'Sign-in needed' : 'Not checked'}</Text>}>
    <TextField text={label} placeholder="Account label" maxLength={60} modifiers={[disabled(!writable), accessibilityLabel('Account label')]} />
    <Button onPress={() => void send({ action: 'rename', provider: account.provider, accountId: account.id, label: label.get() })} modifiers={[disabled(!writable)]}><Text>Save label</Text></Button>
    <Button onPress={() => void send({ action: 'check', provider: account.provider, accountId: account.id })} modifiers={[disabled(!writable)]}><Text>Check sign-in</Text></Button>
    {account.id !== 'current' && <>
      <Button onPress={() => void send({ action: 'login', provider: account.provider, accountId: account.id })} modifiers={[disabled(!writable)]}><Text>Sign in</Text></Button>
      <Button onPress={() => Alert.alert('Disconnect profile?', 'Its native credentials and history will stay on your computer.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Disconnect', style: 'destructive', onPress: () => void send({ action: 'remove', provider: account.provider, accountId: account.id }) }])} modifiers={[disabled(!writable)]}><Text>Disconnect</Text></Button>
    </>}
  </Section>;
}
function AddAccount({ provider, view, send, writable, close }: { provider: 'claude' | 'codex'; view: ProviderAccountsView; send: Send; writable: boolean; close: () => void }) {
  const label = useNativeState(''), directory = useNativeState('');
  const [existing, setExisting] = useState(false);
  return <Section title="Add account" footer={<Text>{existing ? 'Enter the profile folder on your paired computer.' : provider === 'claude' ? 'Claude opens its sign-in browser on your paired computer.' : 'OpenAI sign-in uses a code you can enter on this phone.'}</Text>}>
    <TextField text={label} maxLength={60} placeholder="Work, Personal, Client A" modifiers={[disabled(!writable), accessibilityLabel('Account label')]} />
    <Picker label="Sign-in" selection={existing ? 'existing' : 'new'} onSelectionChange={value => setExisting(value === 'existing')}><Text modifiers={[tag('new')]}>New sign-in</Text><Text modifiers={[tag('existing')]}>Existing profile folder</Text></Picker>
    {existing && <TextField text={directory} placeholder="/path/to/provider-profile" modifiers={[disabled(!writable), accessibilityLabel('Profile folder on computer')]} />}
    <Button modifiers={[disabled(!writable)]} onPress={() => void (async () => {
      const result = await send({ action: 'add', provider, label: label.get(), ...(existing ? { directory: directory.get() } : {}) });
      const added = result?.accounts.find(a => a.provider === provider && !view.accounts.some(old => old.id === a.id && old.provider === provider));
      if (added) { close(); await send({ action: existing ? 'check' : 'login', provider, accountId: added.id }); }
    })()}><Text>{existing ? 'Connect profile' : 'Continue to sign-in'}</Text></Button>
    <Button onPress={close}><Text>Cancel</Text></Button>
  </Section>;
}
function Assignment({ view, send, writable }: { view: ProviderAccountsView; send: Send; writable: boolean }) {
  const target = useNativeState('');
  const [scope, setScope] = useState<'organization' | 'repository'>('organization');
  const [account, setAccount] = useState('codex:current');
  return <Section title="Add assignment" footer={<Text>Repository overrides win over organization assignments, then the default applies. Assigned work pauses when its account is unavailable.</Text>}>
    <Picker label="Apply to" selection={scope} onSelectionChange={value => setScope(value as typeof scope)}><Text modifiers={[tag('organization')]}>Organization</Text><Text modifiers={[tag('repository')]}>One repository</Text></Picker>
    <TextField text={target} placeholder={scope === 'organization' ? 'github.com/flowbi' : 'github.com/flowbi/app'} modifiers={[disabled(!writable), accessibilityLabel('Git host and organization or repository')]} />
    <Picker label="Account" selection={account} onSelectionChange={value => setAccount(String(value))}>{view.accounts.map(a => <Text key={`${a.provider}:${a.id}`} modifiers={[tag(`${a.provider}:${a.id}`)]}>{a.provider} / {a.label}</Text>)}</Picker>
    <Button modifiers={[disabled(!writable)]} onPress={() => { const [provider, accountId] = account.split(':'); try { void send(assignProviderAccount(view, { scope, target: target.get(), provider: provider as 'claude' | 'codex', accountId: accountId! })); } catch (cause) { Alert.alert('Check the assignment', cause instanceof Error ? cause.message : 'Enter a valid Git organization or repository.'); } }}><Text>Save assignment</Text></Button>
  </Section>;
}
export function ProviderAccountsScreen() {
  const state = useProviderAccounts();
  const { view, send, writable } = state;
  const [provider, setProvider] = useState<'claude' | 'codex'>('codex'), [adding, setAdding] = useState(false);
  return <><Stack.Screen options={{ title: 'AI accounts' }} /><Host style={{ flex: 1 }}><List modifiers={[listStyle('insetGrouped')]}>
    <Section footer={<Text>{state.error || (!state.connected ? state.detail : 'Accounts and sign-in stay on your paired computer.')}</Text>}>
      <Picker label="Provider" selection={provider} onSelectionChange={value => { setProvider(value as typeof provider); setAdding(false); }}><Text modifiers={[tag('claude')]}>Claude</Text><Text modifiers={[tag('codex')]}>Codex</Text></Picker>
      <Button onPress={() => void send({ action: 'list' })} modifiers={[disabled(!state.connected || state.busy)]}><Text>{state.busy ? 'Loading…' : 'Refresh accounts'}</Text></Button>
    </Section>
    {view && <>
      {view.accounts.filter(a => a.provider === provider).map(account => <AccountRow key={`${account.provider}:${account.id}:${account.label}`} account={account} send={send} writable={writable} />)}
      <Section title="Default account"><Picker label="For other repositories and chat" selection={view.routing.defaults[provider]} modifiers={[disabled(!writable)]} onSelectionChange={value => void send({ action: 'route', revision: view.revision, routing: { ...view.routing, defaults: { ...view.routing.defaults, [provider]: String(value) } } })}>{view.accounts.filter(a => a.provider === provider).map(a => <Text key={a.id} modifiers={[tag(a.id)]}>{a.label}</Text>)}</Picker><Button onPress={() => setAdding(true)} modifiers={[disabled(!writable)]}><Text>Add account</Text></Button></Section>
      {adding && <AddAccount provider={provider} view={view} send={send} writable={writable} close={() => setAdding(false)} />}
      {view.logins.map(login => <Section key={login.id} title="Sign-in"><Text>{login.message}</Text>{login.code && <Text>{`Code: ${login.code}`}</Text>}{login.url && <Button onPress={() => void Linking.openURL(login.url!).catch(() => Alert.alert('Could not open sign-in'))}><Text>Open provider sign-in</Text></Button>}{login.state === 'waiting' && <Button modifiers={[disabled(!writable)]} onPress={() => void send({ action: 'cancel', loginId: login.id })}><Text>Cancel sign-in</Text></Button>}</Section>)}
      <Section title="Organization assignments" footer={<Text>These rules also cover new repositories in the organization. No automatic switch to personal accounts.</Text>}>
        {!view.routing.rules.length && <Text>No assignments yet</Text>}
        {view.routing.rules.map((rule, index) => <Button key={`${rule.provider}:${rule.target}`} modifiers={[disabled(!writable)]} onPress={() => Alert.alert('Remove assignment?', rule.target, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void send({ action: 'route', revision: view.revision, routing: { ...view.routing, rules: view.routing.rules.filter((_, i) => i !== index) } }) }])}><Text>{`${rule.target} → ${rule.provider} / ${view.accounts.find(a => a.provider === rule.provider && a.id === rule.accountId)?.label}`}</Text></Button>)}
      </Section>
      <Assignment view={view} send={send} writable={writable} />
    </>}
  </List></Host></>;
}
