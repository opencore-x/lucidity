# Mobile UI gotchas

Read the [design guide](../design.md) and [UI review lessons](../ui-review-lessons.md) for current review and acceptance guidance.

## Native layout and visual behavior

### SwiftUI fields can display text newer than their `onTextChange` callback.

Native
acceptance on iOS 26.5 / Expo UI 57 found a 28-character password submitted as 25
characters and a project title missing its last character. `useNativeTextChange`
observes the bound native state through its worklet listener; fields that only save
on blur or submit read `textState.get()` directly. Check the persisted value, not
just what the field displays. A plain image button also needs an explicit content
shape: the task composer's 28pt Send image ignored center taps until it used the
same 44pt rectangular touch target as the microphone.

### An Android editor that never opens may still be a placeholder.

The global task
and project sheets returned `null` while row taps and TypeScript checks passed.
They now provide the core Android editors. Inspect the platform twin before
investigating gesture dispatch or treating a matching filename as feature parity.

### `@expo/ui`'s `Image` takes no remote URL

— only `systemName`, `assetName`, or `uiImage`
(a local `file://`). That does NOT mean remote images are impossible: use
`hooks/useRemoteImageUri`, which caches the URL to a local file via `expo-asset`. Two
separate sessions concluded remote avatars were unsupported because the types say nothing
about URLs. Also note a `uiImage` PNG loads in ORIGINAL rendering mode, so `color` /
`foregroundStyle` are no-ops on it (they only tint template SF Symbols).

### A `Menu` row's icon is sized by the ASSET, not by the `frame` you put on it.

UIKit builds a menu
row from an image+title pair and draws that image at its own icon size, so a `frame({ width: 14 })`
on an `@expo/ui` `Image` inside a `Menu`'s `Button` label is decoration — the octocat on the Code
screen's Repository row came back at roughly 25pt, and the constant naming its size said 14. Read
the failure the right way round: it renders *larger* than the SF Symbols in the same menu, and a
frame that was being honored could only make it smaller, so the mismatch is scale-free and needs no
pixel measuring — which matters, because the obvious fix (lower the constant) is a no-op and looks
like the change didn't take. The only lever that survives UIKit's rescale is transparent margin
baked into the PNG, which is why `components/native/GitHubMark.tsx` ships padded copies of its two
glyphs. Tune that padding against MEASURED INK — crop to the alpha bounding box first — never
against the file's dimensions: `github-mark.png` turned out to carry 12px of margin of its own, so
centring the 120px file on a 192px canvas was 50% ink while the constant said 62.5%, and the octocat
came back a third smaller than the octicon beside it whose 68.2% was real. Ink is also why the two
ratios aren't equal (56.8% filled mark, 59.9% stroked octicon): a silhouette reads heavier than a
stroke at a matched box. Same mechanism is why a `uiImage` row can't tint or dim with its row's
state — a row that ever disables wants a template SF Symbol, not artwork. And the flattening is not
just layout: `bold()` on a menu row's symbol changes NOTHING on a device either (verified), so a
symbol's weight is no more reachable than its size and `font` / `imageScale` are not worth trying.
A menu row's icon is the asset you hand it or the symbol name you pick — nothing else.

### An `@expo/ui` component mounted in a React Native tree red-screens the whole app.

"A SwiftUI view "TextView" (tag: N) is being mounted inside a standard UIView. Double check
that in JSX you have wrapped your component with `<Host>`" — thrown from
`SwiftUIVirtualViewObjCDev didMoveToSuperview`, which names no file of yours. The trap is
that shared components don't advertise which world they belong to: `components/native/Monogram`
is SwiftUI, so dropping an avatar into a `FlatList` row takes the app down. Wrapping each one
in its own `Host` "works" and means a SwiftUI host per list row; the RN twin
(`components/native/RNMonogram`) is the actual answer, sharing `colorFor`/`initialsFor` so a
person stays the same colour on both kinds of screen. Worst part of the timing: an empty list
renders fine, so this only appears once there is one row of real data.

### A translucent header will hide the top of a scroll view.

With `LARGE_TITLE_SCREEN_OPTIONS`,
a `FlatList` that lays content out from the top puts its first row at roughly `y=66` —
behind the nav bar, invisible, and indistinguishable from "no data". Symptom: the list looks
empty while the query is `status: 'success'`. For a chat, anchor to the bottom
(`contentContainerStyle: { flexGrow: 1, justifyContent: 'flex-end' }`). Do **not** reach for
`contentInsetAdjustmentBehavior="automatic"` alongside `flexGrow: 1` — it adds a header-sized
inset that makes content taller than the viewport while the offset stays at the top, so
everything but the first row drops below the fold (and one test message won't reveal it).

### An RN `<View>` wrapping the `Host` silently breaks the native large-title collapse.

react-native-screens drives `headerLargeTitle` by finding a scroll view in the screen's view
hierarchy; interpose a `<View style={{flex:1}}>` between the screen and an `@expo/ui` `Host`
and it never finds the SwiftUI `UIScrollView`, so the title sits frozen while rows slide
underneath. That is the real cause of #190 — it was diagnosed as a UIKit limitation
(expo/expo#40717) and worked around with `LargeTitleRow`, but `app/settings.tsx` never had
the bug because it renders `Host` as the screen's root. **Fix is to delete the wrapper, not
to rebuild the title.** The workaround costs layout too: a heading rendered as a list row
sits below the List's top inset *and* above a full section gap, measuring 142pt from nav bar
to first content against the native 64pt (iPhone 17 Pro). One caveat — iOS still won't draw
the *small* inline title in this arrangement, so keep `useCollapsingTitle`'s `headerTitle`
for that half. `app/journal/*` is the migrated example; six screens still use `LargeTitleRow`.

### The large title and the scroll-edge fade are two different mechanisms — don't infer one from the other.

The gotcha above is real for the *large title*: react-native-screens finds the scroll
view by walking `subviews[0]` from the screen's root
(`ios/helpers/scroll-view/RNSScrollViewFinder.mm` — it is literally a `while` loop on
`subviews[0]`), so anything ahead of the `Host` ends the walk. But the **fade** over content
passing under the bar is drawn by the SwiftUI scroll view itself on iOS 26. It needs nothing from
react-native-screens, survives any number of RN `<View>` wrappers, and doesn't care what the nav
bar's appearance is. The Code screens carried a hand-rolled `HeaderBlurFade` (masked `BlurView`)
on the theory that the native effect couldn't reach a SwiftUI scroll — it was stacking a second
blur on top of a fade iOS was already drawing. Deleted. **How to tell them apart:** the large
title is a frame check (`idb ui describe-all` before/after a scroll); the fade is a pixel check
(crop the top band of two screenshots and diff them — see below).

### `padding` on a `List` resizes the List, and its background stops filling the screen.

It
insets the *frame*, not the content, so the grouped background shrinks with it and the bare
screen shows through as a border down the sides and under the content — reported as "a bar
that looks weird", which points nowhere near the modifier that caused it. It only shows up
where the list doesn't cover the whole screen, so a long list hides it. `padding` on a
`Section` is no good either: that inflates the section's rows (a 71pt row became 83pt)
rather than adding space above it. To put air above a section use
`listSectionMargins({ length: N, edges: 'top' })`.

### A one-pixel black line across a grouped List is a fractional row height, not a render glitch.

Symptom: in a column of two-line rows (title plus a 13pt subtitle), a few dividers run the full
width of the card instead of starting at the text, and cropping shows a single black row of pixels.
It moves when content above it changes, and it disappears on some relaunches, which is how a
session on 2026-09-26 wrote it off as a hot-reload artifact on the computer screen. It isn't. DM
Sans line heights make a two-line row's natural height a fraction of a pixel, so the seam lands
wherever the running total rounds over a pixel boundary. Changing the row spacing only moves it,
and removing the Button wrapper changes nothing. Fix is a whole-point minimum a little above the
natural height (`frame({ minHeight: 44 })` on the row's HStack, see
`components/automations/nativeRows.tsx`). To check for it, scan a narrow crop of the left gutter for
a black row between two card-grey rows rather than trusting your eye; the `ffmpeg ... rawvideo`
recipe below works.

### Nested `onTapGesture` does not reliably win in SwiftUI.

A tappable child inside a
tappable row (e.g. "tap the avatar for the profile, the rest of the row for the chat") loses
to the parent every time. Give a row one destination.

### In React Native, `color: undefined` on `<Text>` is flat BLACK, not the adaptive label colour.

So `color: mine ? '#fff' : undefined` gave dark-on-dark chat bubbles that were
unreadable in dark mode — and perfect in light mode, which is why it shipped. Name a colour
on every branch (`COLORS[scheme].foreground`). Same trap for any translucent fill: a
`rgba(120,120,128,0.20)` surface that reads fine on white nearly vanishes on near-black, so
check both schemes before believing a surface works. `xcrun simctl ui <udid> appearance dark`
flips the simulator.

### A helper called from a Reanimated worklet red-screens unless it says `'worklet'` itself — and a library written for Reanimated 3 will be missing them.

Symptom is
`[Worklets] Tried to synchronously call a Remote Function. Called "<name>" on the UI Runtime`,
thrown from inside `useDerivedValue`, pointing at a file you didn't write. It is not a version
mismatch and not a build problem: worklets 0.10 (our Reanimated 4) refuses the cross-runtime
call that 3.x tolerated, so any dependency whose peer range says `>=3.0.0` may compile, install,
typecheck and lint perfectly and then die on first render. `vendor/border-beam-native` had
exactly one such helper (`padTo`) out of a dozen that were correctly annotated — see its README
for the patch. When vendoring animation code, grep the worklet bodies for every function they
call before believing a green typecheck.

### Most of a `buttonStyle('plain')` row is dead to touch.

A SwiftUI Button hit-tests
where its label actually *draws*, not over the label's frame — so a `<Button><HStack>icon
· label · Spacer · chevron</HStack></Button>` responds on the icon and the text and
ignores the wide gap the `Spacer` opens up, which is most of the row. Symptom: the row
looks right, the accessibility frame reports the full width (`Button: 'Edit Profile'
@(16,414,370x52)`), and taps in the middle silently do nothing. A centred label has the
mirror-image problem — only the word itself is live, so a full-width "Save" is a ~40pt
target in a 370pt row. Fix is one modifier on the inner stack:
`contentShape(shapes.rectangle())`. Verified both directions on the simulator, before and
after. Note `frame({ maxWidth: Infinity })` does NOT do this — a frame is layout, not hit
testing. Also: `disabled` is a **modifier**, not a Button prop (`<Button disabled>` is a
type error, and would have been a no-op).

### A cross-fade partner renders at opacity 0 on the platform that never fades it in, and that reads as a missing title rather than a transparent one.

`useCollapsingTitle` hands
`<Stack.Screen>` a `headerTitle` that starts at 0 and is driven by `useScrollGeometryChange`,
which reports a SwiftUI scroll view's offset and does nothing on Android. So eleven screens had a
title that was present, correct and invisible — the Journal app bar was a back arrow and nothing
else. It hides best on a short screen, because there is nothing to scroll that would have shown
it, and every one of those screens also sets `title`, so they all look configured. Fix is to
supply no custom `headerTitle` on Android and let the Material top app bar draw `title`. Worth
generalising: any prop whose value is animated from a platform-specific signal needs an explicit
"and on the other platform, nothing" branch, because the fallback is not the static version, it
is the initial value forever.

### A `headerSearchBarOptions` search bar VANISHES on iOS 26 unless you say `placement: 'stacked'`.

The default is `placement: 'automatic'`, which older iOS read as the classic bar under the large
title. iOS 26 reads it as `integrated` and puts the field on the nav bar's TRAILING EDGE — where
our screens already have a `headerRight` glass tray — so it collapses to nothing and the screen
looks like it was never given a search bar at all. Reported as "the search bar is hidden behind the
nav bar", which points at layout, insets or the `Host`, none of which are involved. Nothing warns:
the prop is accepted, `navigationItem.searchController` is set, and the nav bar just quietly has no
room. The Tasks screen carried this from the SDK 57 upgrade until 2026-08-12. Note react-native-
screens forces `allowToolbarIntegration: false` when you pick `stacked` (it works around a UIKit
bug that hides the bar on a root screen), so `stacked` is the whole fix — see
`RNSScreenStackHeaderConfig.mm` ~line 606.

### `padding` after `frame` means the constant naming the size is NOT the footprint.

SwiftUI applies
modifiers outside-in, so `frame({width: 88}), padding({all: 12})` draws 112pt across. `SQUIRCLE_SIZE`
is 88 and every JumpRow tile occupies 112 — arithmetic against the constant is out by 24pt a tile,
which over four tiles is a whole tile's worth, and the symptom is a horizontal row that overflows
"impossibly" when the numbers say it fits. `squircleFootprint()` exists so nobody has to remember.
Generalise: before sizing anything against a `frame` constant, check what follows it in the chain.

### A `Host` scrolling under the nav bar shifts its own contents down, and lands on whatever RN laid out beneath it.

A host's *container* safe area is its frame's overlap with the screen's, so
it changes on every frame the view spends crossing the bar. SwiftUI answers each change with an
animated relayout, the RN scroll view knows nothing about it, and because a host doesn't clip, the
content slides out of its frame and draws over the next section. Reported as "the section below the
Deck collides with it while scrolling" — which points at padding or the gap constant, neither of
which is involved, and both are provably fine the moment you stop scrolling. Fix is
`ignoreSafeArea="container"` on the `Host`: a fixed-size host inside a scroll view wants its frame
to be the whole layout. Exposure is any full-bleed `Host` in a scrolling RN tree; a page-style
`TabView` is the greedy case, and `JumpRow`'s short host measured clean.

Worth copying is how it was pinned, because eyeballing screenshots said "no bug" three times —
the collision lasts ~6 frames and a still is almost never one of them. Record the scroll
(`xcrun simctl io <udid> recordVideo`), split it (`ffmpeg -i v.mp4 -vf "crop=2:<h>:<x>:0"
f%04d.png` — one column through both surfaces), and per frame walk that column for
card-colour→background transitions. Every vertical gap in the page is a known constant (147px
Deck→tile, 336px tile height, 123px tile→tile here), so "does any frame hold a gap that isn't in
the set" is a one-line assertion over the whole scroll: 6 bad frames of 207 before, 0 of 428
after. Require ~40px of surface above an edge or antialiased heading text registers as a card and
invents failures.

### A modifier array that changes LENGTH kills every `RNHostView` under it — silently, with no error.

Symptom: the Squad board renders its SwiftUI half (the "Put a squad on <repo>" glass card,
the lead row) and the RN pile of worker cards is simply absent — a mostly-blank screen, and then
sending a message "does nothing" because the worker it spawns is a card on that dead pile. Nothing
in `FleetBoard`, `FleetPile` or `RNHostView` is wrong, and the pile renders perfectly on a cold
launch, so it reads as a Reanimated/SVG/`matchContents` problem. The cause is one conditional spread
two files away, on the `ScrollView` in `ChatSurface`:
`...(transcriptOverride ? [] : [scrollPosition(...)])`. Growing or shrinking that array rebuilds the
view on the SwiftUI side, and an `RNHostView` anywhere below does not survive the rebuild — it comes
back mounted, sized, and empty. Modifier *values* may change freely (`defaultScrollAnchor('top')` vs
`'bottom'` is fine, verified); the array's *shape* may not. Gate on a view, never on the array — the
`scrollPosition` is now unconditional and the jump-to-newest arrow it serves carries the chat-only
gate instead.

What made it look like a cold-launch-only cosmetic bug is that `activeMode` flips *after* mount in
ordinary use: `modeFor` reads a persisted store (hydration race) and then downgrades in-place →
worktree again when the daemon's repo list arrives with `allowInPlace: false`. Either flip hands
`ChatSurface` a `transcriptOverride` it didn't have at mount, so the board dies on a normal launch
while a cold launch that was already in Squad looks fine.

How to tell this class apart in a hurry, because three plausible theories cost the most time here:
put a `backgroundColor` on the RN root and count elements with `idb ui describe-all` rather than
squinting at screenshots. Present-but-invisible (an entering animation stuck at `opacity: 0`) still
lists its `Text` children; a dead host lists nothing at all. And bisect with a `setTimeout` that
forces the transition — `useState(false)` + a 6s flip reproduces a daemon-gated mode switch with no
daemon, which is the only way to test this while another device owns the room. Both "the host
doesn't re-render after mount" and "a late-mounted host is dead" are wrong, and both are one
two-minute experiment to rule out.

### `Unable to get the view config for HStackView` is logged at MODULE LOAD, not at render, so it does not mean the screen you are looking at is broken.

`@expo/ui`'s components call
`requireNativeViewManager` at module scope, so merely importing one anywhere in the graph logs
the warning on Android even if it is never rendered. Chasing those warnings leads you to files
that are fine. The signal that something actually rendered is the red box (`Can't find
ViewManager ...`), and in a release build there is no red box at all. Also note the red box's
stack is the native Choreographer frame, not a JS component stack, so it names no component of
yours — `pnpm check-android` is the tool for that question, not the logs.

### The universal `@expo/ui` API cannot carry an existing iOS list screen, and `Icon` renders nothing on Android.

Both read as the obvious cross-platform bridge and both fail quietly.
`universal/List/types.ts` is `{children, onRefresh, testID}` and does **not** extend
`UniversalBaseProps`, so there is no `modifiers` prop — and this app has 32
`listStyle('insetGrouped')` calls against 32 `<List>` tags, exactly one-to-one. Drop the modifier
and iOS renders `.automatic` instead, a separate branch in `ListStyleModifier.swift`, with no
NavigationStack anywhere in the package to make `.automatic` resolve back to insetGrouped. There
is also no universal `Section` at all, against 83 `<Section>` tags. Separately,
`Icon/index.android.tsx:14` returns undefined for a bare string name and renders **null**, so the
documented "SF Symbols map to Material Symbols automatically" is not what shipped: all 220 symbol
call sites (78 distinct names) need a hand-picked Android icon. Check the props on the universal
component against the modifiers the iOS screen actually uses before assuming a shared component
is a migration path.

### An Android XML icon can become a solid dot or disappear while its types and asset bundle pass.

Expo UI 57's `VectorIconLoader` reads `pathData` and `fillColor`, but ignores strokes and `fillType`. Planning's stroked circle became a dot, its stroke-only plus disappeared, and its even-odd checkmark lost the cutout. Use filled paths with opposite winding for holes, and inspect the rendered asset in the emulator. Native `IconButton` also avoids the text button's padding shrinking an icon inside its touch target.

### A `refreshControl` collapses a ScrollView to zero height on Android, and the screen reads as "no data" rather than as a layout bug.

React Native does not hand the style to the ScrollView
there: it wraps it in an `AndroidSwipeRefreshLayout` and splits the style in two
(`ScrollView.js`, the `Platform.OS === 'android'` branch), sending every layout prop to the
wrapper and the rest to the scroll view. The scroll view inside then measures zero however you
ask it to fill — `flex: 1`, an absolutely positioned parent, a definite height, none of it
works. Symptom: the query resolves, the components run, and the content area is empty. It bites
selectively, which is the confusing part: a List inside a ZStack with an explicit frame is fine
because the frame is handed to it outright, so two screens with the same code render
differently. Diagnose by COLOURING the views apart rather than reading the accessibility tree —
`uiautomator dump` reports "no children" for a view that never rendered and for one that
rendered at zero height, and cannot tell you which.

Retried on 2026-09-08 in five arrangements — absolutely positioned wrapper, `flex: 1` on both, an
explicit measured height from the wrapper's `onLayout`, the ScrollView as the Host's only child
with `flex: 1`, and the same with no `style` prop at all — and every one of them is dead. Colour
`contentContainerStyle` and nothing paints either, so it is the whole subtree and not just the
frame; same on a pushed screen and on a tab scene. **But it is NOT a blanket platform limit:**
`app/(tabs)/(dashboard)/index.tsx` has a working `RefreshControl` and the Dashboard renders fine.
So the difference is positional, the fix is probably one line, and the way to find it is to diff
those two trees rather than to try a sixth style.

### An SF Symbol that throws takes the screen with it.

`iconFor` used to throw in `__DEV__` on
an unmapped name, on the theory that a silent hole is worse than a loud failure. It is not:
`tray.fill` blanked the entire Tasks screen, and a blank screen is far harder to read than a
missing glyph. The lookup warns and draws a dot; `pnpm check-android` is where the strictness
lives now, sweeping every `systemName`, `systemImage` and Destination `icon:` in the app.

### expo-blur on Android needs a `blurTarget`, and without one it silently draws nothing.

It
warns once and falls back to no blur at all, so `experimentalBlurMethod` on its own changes
nothing — the tab bar stayed transparent enough to read the Code screen's composer through it.
Wiring a target means threading a ref from every screen's content up to a bar that floats over
all of them. Android gets a tonal surface instead, which is the Material idiom anyway.

### "A SwiftUI `Host` reads UIKit's safe area, not RN's" is true, and it does NOT mean each screen has to inset itself.

The two are different questions and conflating them turns a one-line change
into a ten-screen sweep. What a `Host` cannot be *told* is an inset: inflating RN's safe-area
context reaches nothing inside it, which is why the floating bottom bar needed `ListBottomInset`
and why `BAR_RESERVED` is added by hand in a dozen places. What a `Host` obeys perfectly well is
its own FRAME, because it is an RN view like any other. So a chrome that wants room on an edge can
take it by making the scene container smaller instead of by announcing an inset, and every screen
inside comes out narrower having been told nothing. react-navigation exposes exactly that container
as the `sceneStyle` screen option (`elements/Screen.js`: `<Background style={[styles.container,
style]}>` wrapping a `flex: 1` content `View`), so one `sceneStyle` in `(tabs)/_layout.tsx` insets
every tab screen, SwiftUI ones included. That is how the iPad rail leaves itself room. Two details
that make it safe: it styles a view that is ALREADY in the hierarchy rather than adding one, so the
`subviews[0]` walk in `RNSScrollViewFinder.mm` that drives the native large-title collapse is
untouched (see the wrapper gotcha above, which is about adding a view, not about styling one); and
use `padding` rather than `margin` so the scene still paints full width and its background bleeds
under the floating glass. The reserved value must also be a CONSTANT, never animated: ten screens
relayouting on every frame of a spring is the arrangement where a `Host` slides its contents over
the section below it, which is why the rail reserves its collapsed width only and its expanded
state floats over content instead.

### A view wrapped in the tab bar's `GlassMaterial` can render, log and still be invisible.

The
Act pill's component ran, its state said active, and nothing appeared, not even in
`idb ui describe-all`. `GlassMaterial` lays its children out absolutely and takes its size from
the caller's `style`, which suits the bar's fixed geometry. Around content that sizes itself it
collapses to 0x0 and takes its children with it. Put the glass behind the content instead
(`style={StyleSheet.absoluteFill}` on the glass inside a normally laid out `View`); `ActPill`'s
`Glass` helper is the worked example. The fastest way to split "not mounted" from "mounted and
collapsed" was a plain red `View` next to it: it showed up exactly where the pill should be.

## Navigation, state and screen composition

### `headerLargeTitle: false` is required when a screen draws its own `LargeTitleRow`.

Omit
it and the title renders twice — once natively, once in the list.

### A failed fetch must not render as an empty state.

`data ?? []` turns an error into "you
have nothing", which sent one session hunting a phantom server bug. Surface the error.

### The tab bar's overflow menu is sized by THREE things, and two of them are silent when they drift.

`MENU_ITEMS` in `components/tabbar/MenuPanel.tsx` looks like plain data, but
each row also needs a hand-declared `useSharedValue` (hooks can't be called in a loop, so
this can't be automatic), and the panel's height comes from a separate arithmetic in
`constants.ts`. Miss the shared value and the row renders `undefined.get()`, taking down the
whole app with a red screen pointing at an animation file nowhere near the line you edited.
Miss the height and there's *no error at all* — the row draws outside the glass panel,
underneath the bar, and reads as a rendering bug. `MENU_ITEM_COUNT` had already drifted to 4
against 5 real rows before anyone noticed. Both are now runtime: the shared values are
over-provisioned to `MAX_MENU_ITEMS` with a `__DEV__` warning, and `menuHeight(n)` is a
function. Still keep `MENU_ITEMS` and `LucidTabBar`'s `OVERFLOW_ICONS` in step (drift there
only costs a missing morph, never a crash).

### `Stack.Protected` decides whether a route EXISTS, not which one you land on — and a `<Redirect>` in the ROOT layout points at nothing.

Both fail the same way: a blank screen
with no error. Gating a first-run screen with `<Stack.Protected guard={!hasOnboarded}>` makes
it reachable and never shows it, because expo-router still picks the initial route the usual
way. The obvious fix — returning `<Redirect href="/welcome" />` early from the root layout —
is worse: that `return` happens *before* the layout's `<Stack>` renders, so the route it names
does not exist yet and you land on black. The redirect has to live inside the navigator, i.e.
in the layout of the group you're redirecting *away* from (`app/(tabs)/_layout.tsx`), where
the sibling route is real.

### Signing in does not NAVIGATE, so any screen you were on when you signed in is gone.

Clerk flips `isSignedIn`, the root layout's `Stack.Protected` rebuilds the tree, and whatever
you were looking at is simply no longer a route — there is no transition to hook and nothing
in the router to go "back" to. It reads as a bug in the screen you left. Anything that has to
survive that (an invite token, a shared link, a deferred action) has to be parked outside the
navigator and picked up on the other side; `stores/pendingInviteStore.ts` is the worked
example, and the pickup belongs in `app/(tabs)/_layout.tsx` next to the onboarding redirect
for the reason above it. Same applies doubly to sign-UP, which leaves the app entirely for an
email code, so the state must be persisted rather than merely in memory.

### Typed routes reject a template literal, even a correct one.

``router.push(`/(auth)/${mode}`)``
fails `check-types` with a wall of 200-odd literal union members, because expo-router's
generated `Href` is a union of exact strings and a template type is not assignable to it. It
reads as "this route doesn't exist" when the route is fine. Use the object form —
`router.push({ pathname: '/(auth)/sign-in', params })` — and branch on the pathname rather
than interpolating it.

### A static route segment silently shadows its dynamic sibling.

`/profile/[handle]` means
`app/profile/edit.tsx` makes `@edit` unreachable forever — the static file wins. That's why
`HANDLE_RESERVED` in `packages/shared/src/constants.ts` exists and why it lists route words
(`edit`, `settings`, `p`, …). Before adding a file under a directory that has a `[param]`
route, either reserve the word or nest one level deeper (`profile/edit/handle.tsx` is three
segments and cannot collide).

### A bare href to a screen that lives in ANOTHER tab switches tabs instead of pushing, so there is no back button.

Symptom is a missing back chevron, which reads as a header-options problem
— the screen must be unregistered in the root `Stack`, or someone set `headerBackVisible:
false`. Neither is involved: `router.push('/projects')` from the Tasks screen resolves to
`(tabs)/(projects)/projects.tsx`, and pushing a route that belongs to a different tab is a tab
switch, which has nothing to go back to. Projects holds no slot on the bar either, so the only
way out was the overflow chevron. Nothing catches it — the href is a real route, and typed
routes don't help because `JumpRow` casts `d.href` on the way to `router.push`. The
`(dashboard)` pair fail the same way with a *worse* tell: `/today` and `/milestones` do get a
back button once you're on the Dashboard tab, so from Tasks you land somewhere that looks fine
and sends you to the wrong place. Fix is a copy of the screen in the *calling* stack —
expo-router shared routes, i.e. a one-line `export { default } from '../(other)/screen'` — and
a group-qualified href (`/(tabs)/(search)/projects`). Duplicate paths across groups are fine:
`checkForDuplicatedConfigs` compares patterns *including* the group segments, so the two are
distinct and the bare path still resolves to the original. Rule of thumb: a hub screen's jump
targets have to live in that hub's own stack, which is exactly why the Dashboard's copies of
Today and Milestones sit in `(dashboard)`.

### `navigation.navigate(tabName)` on the tab that is ALREADY focused is a silent no-op — it does not pop that tab's nested stack.

Symptom: tap Today, then tap the Dash slot, and nothing
happens, ever. It reads as *intermittent* because the header back chevron and the swipe-back
still work, so you only meet it when you reach for the tab bar. Today/Milestones/Notes are
*pushed inside* the `(dashboard)` stack rather than being tabs of their own, so standing on one
still leaves `(dashboard)` focused and the "go to Dashboard" press has nowhere to go. A stock
`BottomTabBar` branches here and pops; our hand-rolled `LucidTabBar` didn't. Fix is to dispatch
`{ type: 'POP_TO_TOP', target: route.state.key }` when the pressed tab is the focused one —
written out longhand because expo-router re-exports `StackRouter` but **not** `StackActions`
(`expo-router/react-navigation` is only `native` + `elements`; `StackActions` sits under the
unexported `routers` subpath). Always pass `target`, or the action bubbles up and pops the root.
Related: a menu of destinations must not `router.push`. Pushing the route you're already on, or
hopping A→B→A, stacks duplicates, so back then needs as many presses as you made hops — which
reads as a dead button. `router.navigate` pops to an existing entry instead.

### A full-screen dismiss backdrop is invisible until it eats a touch.

`LucidTabBar` grows to
`BACKDROP_HEIGHT` (the whole screen) and mounts a `Pressable` over everything whenever
`isMenuOpen`. Any path that navigates without also clearing that state leaves the app rendering
perfectly and responding to nothing. The old voice overlay's `Modal` failed the same way (removed
on 2026-09-26, when the Lucid pill replaced it). Two ways in here: the pill's pan committed a tab without
calling `closeMenu`, and `toggleMenu` decided open-vs-closed by reading `menuProgress.get()`, a
**spring in flight** — two toggles landing inside one animation both saw the stale value and
both re-opened. Keep a separate shared value for where the animation is *heading* and never
branch on the animated one; that one is for drawing only.

### A `persist`ed zustand store reads its DEFAULTS for the first render or two, and the screen that branches on one lands somewhere wrong.

SecureStore is async, so `persist` rehydrates *after* the
first render — until then every field is its initial value. `hasOnboarded` in
`stores/navPrefsStore.ts` is false for everyone during that window, and `(tabs)/_layout.tsx`
redirected to `/welcome` on it, so people who onboarded months ago got the first-run screen again.
Reported as "onboarding keeps coming back after a crash", which points at persistence having
failed; nothing was wrong with the stored value, and reading it a few frames later showed it
perfectly intact. It reads as *intermittent* because whether the redirect wins depends on how fast
the keychain answers, so it shows up after a crash, a reload or a cold start on a busy device and
never when you sit down to reproduce it. The damage isn't just the wrong screen: that screen's
"Do you write code?" toggle *flips* the Code slot, so a stale bounce silently rewrote the tab bar
of someone who had just changed it. Fix is a `hasHydrated` flag set from `onRehydrateStorage` —
which must fire on **failure** as well as success, or a keychain error leaves the app rendering
nothing forever — and the layout returning `null` until it flips. `partialize` it out of the
persisted set, or it comes back as `true` before it is true. Generalise: any store under
`createJSONStorage(() => secureStorage)` has this window, and *deciding* anything from one — a
redirect, a guard, a fetch key — has to wait for hydration rather than read a default and act.

### A screen missing from the root `Stack` still WORKS — it just silently loses the shared header options, and the two symptoms don't look related.

expo-router registers a file-based route
whether or not `app/_layout.tsx` declares a `<Stack.Screen>` for it, so nothing errors and
navigation is fine; what the route loses is `LARGE_TITLE_SCREEN_OPTIONS`. That shows up as (a) the
heading "missing" — the screen's own `title` is still set, but without `headerLargeTitle` it renders
as a small inline label nobody reads as the page heading — and (b) a back button labelled with the
*previous* route instead of a bare chevron, because `headerBackButtonDisplayMode: 'minimal'` is in
that same shared object. So one omission is reported as two bugs ("Procurement has no heading" and
"the back button says ‹ (tabs)"), and neither points at the layout file. It hides well because every
such screen sets its own `title` inline via `<Stack.Screen options={{ title }} />` and therefore
looks configured. The tell that it had already confused someone: `app/profile/edit/*` carried
`headerLargeTitle: false` to switch off a large title it was never getting. Eleven routes were
unregistered on 2026-08-12 (procurement, standups, standup, note, notifications, orbs-demo, org,
both organizations screens, both profile/edit screens). Audit with a fixed-string match, not a plain
grep — the route names contain `[...]`, which a bare `grep` reads as a character class and reports
registered routes as missing:

    for f in $(find app -name '*.tsx' -not -path 'app/(tabs)/*' -not -path 'app/(auth)/*' \
      | sed 's|^app/||;s|\.tsx$||' | grep -v '^_layout\|^+'); do
      grep -qF "name=\"$f\"" app/_layout.tsx || echo "UNREGISTERED: $f"; done

### An `app/*.android.tsx` route file ships in the iOS bundle, because `require.context` has no platform filter.

Metro's platform extension (`Foo.android.tsx` beating `Foo.tsx`) is exact for
anything reached by an *import specifier*, which is why the twin approach works at all under
`components/`. Route files are not reached that way: expo-router enumerates them with
`require.context`, `DependencyGraph.matchFilesWithContext()` takes no platform argument, and
expo-router's own filter regex puts its optional `(?:\.android|\.web)?` group *after* a greedy
`.*`, so `./foo.android.tsx` matches on iOS too. Metro then emits a real `require()`. Measured on
2026-09-07: one trivial `app/*.android.tsx` importing `@expo/ui/jetpack-compose` added **+73KB to
a minified iOS bundle** (+94KB dev, 68 modules) and pulled Compose-only view names
(`TriStateCheckboxView`, `PullToRefreshBoxView`) into an iPhone build that previously had none.
Read the failure the right way round: iOS scores the foreign file specificity -1 at
`getRoutesCore.js:559` and never calls its lazy getter, so **routing is correct and pixels are
safe** — nothing looks wrong, the bytes are just there. Rule: every Android implementation lives
under `components/`, and any `app/*.android.tsx` is a one-line re-export. Related trap in the same
file: an `.android.tsx` route with **no base `.tsx` sibling** throws at boot on Android
(`getRoutesCore.js:752`) while disappearing silently on iOS.

### A `.android.tsx` file CANNOT import its own base name — it imports itself.

Metro resolves
the platform extension first, so `CardShell.android.tsx` doing `import { CARD_BG } from
'./CardShell'` resolves back to `CardShell.android.tsx` and the module recurses until the stack
blows. It surfaces as `RangeError: Maximum call stack size exceeded` with the red box pointing at
the twin's own first line, which reads like a render loop or a bad hook, and the import that
caused it looks completely ordinary. Worse when a third file is involved: `RNMonogram` imports
`colorFor` from `Monogram`, so on Android `Monogram.android.tsx` importing `./Monogram` got a
cycle rather than a self-reference, and the twin imported the component that renders it. Four
twins had this on 2026-09-07. The fix is a neutral module with no twin of its own that both sides
import (`cardTokens.ts`, `deckLayout.ts`, `destinations.ts`, `monogramIdentity.ts` are the worked
examples). That also means one destination list and one colour palette instead of copies that
drift. Rule: when you write `X.android.tsx`, anything it needs from `X.tsx` has to move to a
third file first.

### Metro's platform extension does not apply to a twin's EXPORTS, so a twin that exports less than its original is a landmine.

`JumpRow.android.tsx` re-exported its neutral module by
listing names by hand and missed `squircleFootprint`; the Tasks screen imports it, got
`undefined`, and died with `TypeError: undefined is not a function` pointing at a line of
arithmetic that was perfectly correct. Match the iOS file's `export *` rather than enumerating.
`pnpm check-android` reports this now, along with any SF Symbol the lucide map does not know.

## Inspecting the UI

### `sips -c H W` crops from the CENTRE, not the top left.

So "crop the top 700 rows and compare"
silently compares the middle of the screen instead, and two screenshots that differ only near the
nav bar come out byte-identical — which reads as "my change had no effect" and is how one session
nearly concluded a component was dead code. Use `ffmpeg -i in.png -vf "crop=W:H:X:Y" out.png`,
which takes an explicit offset, and diff numerically rather than by eye:
`ffmpeg -i a.png -i b.png -lavfi "blend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-" -f null -`.

### `idb ui tap` does NOT flip a SwiftUI `Toggle` — swipe it instead.

The tap is accepted,
nothing happens, and the switch's `AXValue` reads `1` whatever state it's in, so both the
screenshot and the accessibility tree say "still on" and it looks like `onIsOnChange` was
never wired up. `idb ui swipe <x> <y> <x+30> <y>` across the switch flips it every time.
Cost an hour of chasing a controlled-component bug that didn't exist. Assert on the pixel,
not `AXValue`: crop the switch and sample it (`6da37b`-ish green is on, `78787a` grey is
off) with the `ffmpeg … scale=1:1 … rawvideo` recipe below.

### Verify UI by reading the accessibility tree, not just screenshots.

`idb ui describe-all`
gives element frames, which is how the y=66-behind-the-header bug was actually found.
`idb ui tap` takes **point** coordinates (402×874 on an iPhone 17 Pro) while screenshots are
**pixels** (1206×2622) — divide by the 3× scale or every tap silently lands off-screen and
looks like a dead button. `idb` also needs `idb_companion --udid <udid>` running, or taps
no-op with no error. The `ios-simulator` MCP wraps the same CLI, so if `idb` itself isn't
installed its `ui_*` tools fail with `spawn idb ENOENT`; `python3 -m pip install --user fb-idb`
puts it in `~/Library/Python/3.9/bin`, which is not on PATH.

### But `LucidTabBar` is invisible to that tree — it has no accessibility elements at all.

Every
control in it (the capsule, all five pill slots) is a bare `Animated.View`/`View` carrying
`accessibilityRole` + `accessibilityLabel` but no `accessible`, and RN only promotes a View to an
a11y element when `accessible` is set. So `idb ui describe-all` on a tab screen returns the nav bar,
the SwiftUI fabs and the composer, and simply omits the entire bar — which reads as "the bar didn't
render" rather than "the bar isn't exposed". Verify it by **pixel** instead: crop the capsule
(centre ≈ point 358,824 on an iPhone 17 Pro → px 1074,2472) and sample the colour —
`ffmpeg -i shot.png -vf "crop=20:20:1064:2462,scale=1:1" -f rawvideo -pix_fmt rgb24 - | xxd -p`
prints one hex triple, which is an exact assertion (`ff3b30` = the stop state, `c1c1c1` = the Lucid
mark) rather than an eyeball. Taps still work fine — hit-testing doesn't need a11y. This is also a
real VoiceOver gap, not just a testing one.
