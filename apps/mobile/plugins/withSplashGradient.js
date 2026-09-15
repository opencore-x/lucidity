const { withMod } = require('@expo/config-plugins');
const { copyFile, mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');

const IMAGE_NAME = 'LuciditySplashGradient';
const VIEW_ID = 'LUCIDITY-SplashGradient';

/**
 * Register BEFORE expo-splash-screen: its storyboard modifier then runs first, and this adds
 * a background behind its centered logo. The gradient follows the full window, including iPad
 * rotation; keeping the logo separate preserves its 144pt size and aspect ratio.
 */
module.exports = function withSplashGradient(config) {
  return withMod(config, {
    platform: 'ios',
    mod: 'splashScreenStoryboard',
    async action(config) {
      const document = config.modResults.document;
      const view = document.scenes?.[0]?.scene?.[0]?.objects?.[0]?.viewController?.[0]?.view?.[0];
      if (!view?.subviews?.[0]?.imageView?.some((image) => image.$.image === 'SplashScreenLogo')) {
        throw new Error('Splash gradient requires expo-splash-screen’s centered logo storyboard.');
      }

      const bounds = view.rect[0].$;
      const images = view.subviews[0].imageView;
      view.subviews[0].imageView = [
        {
          $: {
            id: VIEW_ID,
            userLabel: IMAGE_NAME,
            image: IMAGE_NAME,
            contentMode: 'scaleToFill',
            clipsSubviews: 'YES',
            userInteractionEnabled: 'NO',
            translatesAutoresizingMaskIntoConstraints: 'NO',
          },
          rect: [
            { $: { key: 'frame', x: '0', y: '0', width: bounds.width, height: bounds.height } },
          ],
        },
        ...images.filter((image) => image.$.id !== VIEW_ID),
      ];

      const constraints = view.constraints[0];
      constraints.constraint = constraints.constraint.filter(
        (constraint) => constraint.$.firstItem !== VIEW_ID && constraint.$.secondItem !== VIEW_ID
      );
      for (const edge of ['top', 'bottom', 'leading', 'trailing']) {
        constraints.constraint.push({
          $: {
            id: `${VIEW_ID}-${edge}`,
            firstItem: VIEW_ID,
            firstAttribute: edge,
            secondItem: view.$.id,
            secondAttribute: edge,
          },
        });
      }

      const resources = document.resources[0];
      resources.image = [
        ...resources.image.filter((image) => image.$.name !== IMAGE_NAME),
        { $: { name: IMAGE_NAME, width: '1080', height: '2160' } },
      ];

      if (!config.modRequest.introspect) {
        const { projectRoot, platformProjectRoot, projectName } = config.modRequest;
        const assetPath = path.join(
          platformProjectRoot,
          projectName,
          'Images.xcassets',
          `${IMAGE_NAME}.imageset`
        );
        await mkdir(assetPath, { recursive: true });
        await copyFile(
          path.join(projectRoot, 'assets/images/splash-background.png'),
          path.join(assetPath, 'background.png')
        );
        await writeFile(
          path.join(assetPath, 'Contents.json'),
          JSON.stringify({
            images: [{ idiom: 'universal', filename: 'background.png' }],
            info: { version: 1, author: 'lucidity' },
          }) + '\n'
        );
      }
      return config;
    },
  });
};
