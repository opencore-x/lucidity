const path = require('path');

const { getDefaultConfig } = require('expo/metro-config');
const { gitSource } = require('./scripts/gitSource.cjs');

const config = getDefaultConfig(__dirname);

// Whisper ships ggml `.bin` weights (and `.wav` samples) that Metro must treat as assets, not
// source (M8 #296).
config.resolver.assetExts.push('bin', 'wav');

// `@expo/ui` is two disjoint libraries behind one module name. `swift-ui` is SwiftUI and exists
// only on iOS: on Android its components still import fine and still render, and the first frame
// that mounts one kills the app with `Can't find ViewManager 'ViewManagerAdapter_ExpoUI_HStackView'`.
// Nothing in the types or the import path says so.
//
// So on Android the whole entry point goes to `shims/swift-ui`, which draws the same markup with
// React Native views (see the note at the top of that file for what it does and does not promise).
// A hand-written `.android.tsx` twin still wins over both, because Metro resolves the platform
// extension when it resolves the FILE, long before this hook sees the specifier — the shim only
// ever catches modules nobody has twinned yet.
//
// Scoped to the exact specifier: `@expo/ui/swift-ui/modifiers` is plain JavaScript that builds
// `{ $type, ... }` descriptors, works on Android as-is, and is what the shim reads.
const SWIFT_UI_SHIM = path.resolve(__dirname, 'shims/swift-ui/index.tsx');

const upstreamResolve = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'android' && moduleName === '@expo/ui/swift-ui') {
    return { type: 'sourceFile', filePath: SWIFT_UI_SHIM };
  }
  return (upstreamResolve ?? context.resolveRequest)(context, moduleName, platform);
};

// Settings asks the Metro that served its bundle which branch and commit that checkout is on. A dev
// build's own config is from its last native build, so without this a phone running another
// worktree's JavaScript looks exactly like one running yours (lib/appVersion.ts).
const upstreamMiddleware = config.server.enhanceMiddleware;

config.server.enhanceMiddleware = (middleware, server) => {
  const next = upstreamMiddleware ? upstreamMiddleware(middleware, server) : middleware;
  return (req, res, fallthrough) => {
    if (req.url !== '/lucidity/source') return next(req, res, fallthrough);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(gitSource(__dirname)));
  };
};

module.exports = config;
