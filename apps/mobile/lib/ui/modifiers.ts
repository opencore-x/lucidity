// Re-exports every SwiftUI view modifier from @expo/ui, swapping in our
// DM Sans-aware `font` so native text renders the brand font. Import modifiers
// from here instead of '@expo/ui/swift-ui/modifiers' across the app.
//
// The explicit `font` re-export intentionally shadows the one from the star export — that IS the
// point of this module. Valid ESM (a named export wins over a `export *` of the same name), but
// import/export can't tell an intentional override from a collision, so it's disabled here.
/* eslint-disable import/export */
export * from '@expo/ui/swift-ui/modifiers';
export { font } from './font';
/* eslint-enable import/export */
