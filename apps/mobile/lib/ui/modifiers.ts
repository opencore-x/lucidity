// Re-exports every SwiftUI view modifier from @expo/ui, swapping in our
// DM Sans-aware `font` so native text renders the brand font. Import modifiers
// from here instead of '@expo/ui/swift-ui/modifiers' across the app.
export * from '@expo/ui/swift-ui/modifiers';
export { font } from './font';
