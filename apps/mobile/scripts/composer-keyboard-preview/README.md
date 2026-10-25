# Composer hardware keyboard regression probe

This isolated, selection-bound SwiftUI app uses the production keyboard modifier. It sends no real messages.
Run `bash apps/mobile/scripts/composer-keyboard-preview/run.sh SIMULATOR_UDID` on a booted simulator.
The Python interpreter (`PYTHON`, default `python3`) needs `fb-idb`; `idb_companion` must be installed.

The script verifies trailing newlines and continued typing, Shift+Enter at the caret, replacement of selected text, both Shift keys with Return and keypad Enter, continued focus,
Cmd+Enter steering without submission, and plain Enter submission. The fixture and build products
stay in `.context/composer-keyboard`. The Expo registration is checked by the full device build.

Simulator success does not replace testing the physical iPad keyboard. UIKit replacement edits explicitly notify the native text binding; the submit suppression lasts through key-up so deferred Return handling cannot send a modified key.
