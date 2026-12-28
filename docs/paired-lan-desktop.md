# Desktop reading over Wi-Fi

With `LUCIDITY_DESKTOP_PAIRED_LAN=1`, Desktop on a Mac reads from its paired computer over the local network. Without it the key helper is never configured or started. Windows, Macs that cannot make a Secure Enclave key and Desktop on the paired computer itself stay as they are, with no error shown. Key custody and the enrollment protocol are in [paired-lan-enrollment.md](paired-lan-enrollment.md), and the module is `apps/desktop/src/pairedLanDesktop.ts`.

## What goes over Wi-Fi

Desktop enrolls for the computer's Settings and the one conversation being viewed. A lease for that conversation serves its newest page and Settings, whether the relay is up or not. Older pages, opening Main, live output, the list of conversations and every send stay on the relay. Without the relay, only the last conversation that was enrolled can be read, so switching to another one does not load it.

Desktop also asks for [every conversation](paired-lan-enrollment.md#a-lease-for-every-conversation). A computer with that switch on grants it, and then the newest page of any conversation in the sidebar opens without the relay. Desktop does not list conversations over Wi-Fi, so one that starts on the computer during an outage appears only once the relay is back.

While the relay is up it is asked as well if the computer has not answered within 300 ms, and whichever answers first is shown. A computer that stops answering is not asked again until a check succeeds, which is tried every 15 seconds. A refusal from the computer is final, as on the phone: it shows once as an error and reads use the relay until there is a new lease.

The key lives only in the helper's memory. Quitting Desktop during an internet outage ends Wi-Fi reading until the internet is back.

## Testing with two computers

This has not been run on two computers. It needs the API serving enrollment (`LUCIDITY_PAIRED_LAN_ENROLLMENT=1`), a released agent on the Mac mini with `LUCIDITY_DAEMON_PAIRED_LAN=1`, and a released Desktop on the MacBook (the Intel build on an Intel MacBook). A local `pnpm package` build is not in the signed release catalog, so the computer refuses to enroll it.

Check the MacBook first. An Intel Mac needs an Apple security chip for this to do anything:

```sh
system_profiler SPiBridgeDataType
```

A T2 Mac names the "Apple T2 Security Chip" there. With the command line tools installed, this asks the system the same question directly and prints `true` or `false`:

```sh
swift -e 'import CryptoKit; print(SecureEnclave.isAvailable)'
```

`false` means the MacBook stays on the relay and nothing below applies.

On the Mac mini, give the agent its switch and restart it. I have not tried this on an installed agent:

```sh
launchctl setenv LUCIDITY_DAEMON_PAIRED_LAN 1
launchctl setenv LUCIDITY_DAEMON_PAIRED_LAN_ALL_CONVERSATIONS 1
launchctl kickstart -k gui/$(id -u)/my.lucidity.daemon
```

On the MacBook, quit Desktop and start it from Terminal with its switch:

```sh
LUCIDITY_DESKTOP_PAIRED_LAN=1 "/Applications/Lucidity Build.app/Contents/MacOS/Lucidity Build"
```

Open a conversation and wait half a minute. macOS should ask to let Lucidity find devices on the local network, so allow it. If the firewall is on at the Mac mini, allow incoming connections for the agent too. Then unplug the router's internet cable, leaving Wi-Fi up: Settings and that conversation should still open, and so should any other conversation in the sidebar. Plug it back in afterwards. Without the second switch on the Mac mini, only the one conversation opens.

Then check these. In every relay case the chat should keep working with no error and no visible wait.

| Situation | Expected |
| --- | --- |
| Local Network declined (System Settings, Privacy & Security, Local Network) | Relay only. Unplugging the internet shows the computer as offline. |
| Mac mini gets a new address | Wi-Fi again within about 15 seconds. |
| Mac mini sleeps and wakes | Offline while asleep, then both routes return. |
| Guest or isolated Wi-Fi | Relay only. |
| VPN on the MacBook | Relay, unless the VPN allows local network traffic. |
| Two Macs with an agent on the network | Only the paired one is read. |
| MacBook removed from devices, Mac mini online | Wi-Fi reading stops within about 15 seconds. |
| MacBook removed while the Mac mini is offline from the internet | Wi-Fi reading can continue until the lease ends. |
| MacBook clock a few minutes wrong | Relay only. |
| Worktree archived on the Mac mini during an outage | It does not load. The others still do. |
| Main turned off on the Mac mini during an outage | Main does not load. Worktrees still do. |
| Agent restarted without `..._ALL_CONVERSATIONS` | Wi-Fi is refused until Desktop enrolls again, then one conversation. |
| Home Wi-Fi to a phone hotspot and back | Relay on the hotspot, Wi-Fi again at home. |
| Sign out | Nothing is read over Wi-Fi. |
| Desktop started without the switch | `pgrep lucidity-lan-helper` prints nothing. |
