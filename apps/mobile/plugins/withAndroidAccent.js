const {
  withAndroidColors,
  withAndroidStyles,
  AndroidConfig,
} = require('@expo/config-plugins');

const { assignColorValue } = AndroidConfig.Colors;
const { assignStylesValue, getAppThemeGroup } = AndroidConfig.Styles;

/**
 * Points Android's stock widgets at the app's own accent instead of AppCompat's teal.
 *
 * There are nineteen bare `<ActivityIndicator />`s in this app, and on Android a bare one is
 * drawn in `colorAccent` — which is teal, because nothing had ever set it. So every loading
 * screen in a black-and-white app spun a teal ring, and the same colour reaches the text cursor,
 * the selection handles and the stock ripple. Setting it once here is the whole fix; giving
 * nineteen call sites an explicit `color` would also change them on iOS, where the default is
 * already right.
 *
 * White because the app is forced dark. When the seed moves off black and a real Material scheme
 * arrives, this is one of the places that follows it — `lib/androidTheme.ts` holds the JS half.
 *
 * A plugin and not a hand edit to `styles.xml` for the reason spelled out at the top of
 * `withFreeTeamSigning`/`withAndroidRelease`: `/android/` is gitignored generated output, and a
 * hand edit there survives exactly until the next `expo prebuild`, silently.
 */
const ACCENT = '#FFFFFF';

const withAndroidAccent = (config) => {
  config = withAndroidColors(config, (cfg) => {
    cfg.modResults = assignColorValue(cfg.modResults, {
      name: 'colorAccent',
      value: ACCENT,
    });
    return cfg;
  });

  return withAndroidStyles(config, (cfg) => {
    cfg.modResults = assignStylesValue(cfg.modResults, {
      add: true,
      // BY NAME ONLY. `getAppThemeLightNoActionBarGroup()` matches on the parent too, and this
      // app's AppTheme is `Theme.AppCompat.DayNight.NoActionBar`, so it matched nothing and
      // appended a SECOND `<style name="AppTheme">`. That fails nine minutes into the build at
      // `mergeDebugResources` with "Found item Style/AppTheme more than one time", which names
      // the file and not the plugin that wrote it.
      parent: getAppThemeGroup(),
      name: 'colorAccent',
      value: '@color/colorAccent',
    });
    return cfg;
  });
};

module.exports = withAndroidAccent;
