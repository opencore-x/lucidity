const assert = require('node:assert/strict');
const { copyFile, mkdir, mkdtemp, readFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const withSplashScreen = require('expo-splash-screen/app.plugin.js').default;
const withSplashGradient = require('./withSplashGradient');

test('native splash keeps the logo above a full-window gradient across repeated prebuilds', async (t) => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'lucidity-splash-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const projectName = 'SplashFixture';
  const platformProjectRoot = path.join(projectRoot, 'ios');
  const sourceRoot = path.join(platformProjectRoot, projectName);
  const asset = path.join(projectRoot, 'assets/images/splash-background.png');
  await mkdir(sourceRoot, { recursive: true });
  await mkdir(path.dirname(asset), { recursive: true });
  await copyFile(require.resolve('../assets/images/splash-background.png'), asset);

  // Use Expo's real storyboard provider and logo modifier, including its template on a clean build.
  const config = withSplashScreen(
    withSplashGradient({ name: projectName, slug: 'splash-fixture', _internal: { projectRoot } }),
    {
      image: './assets/images/splash.png',
      imageWidth: 144,
      resizeMode: 'contain',
      backgroundColor: '#000000',
    }
  );
  const render = () =>
    config.mods.ios.splashScreenStoryboard({
      ...config,
      modRequest: {
        projectRoot,
        platformProjectRoot,
        projectName,
        platform: 'ios',
        modName: 'splashScreenStoryboard',
      },
    });

  const first = await render();
  const view = first.modResults.document.scenes[0].scene[0].objects[0].viewController[0].view[0];
  const [background, logo] = view.subviews[0].imageView;
  assert.equal(background.$.image, 'LuciditySplashGradient');
  assert.equal(background.$.contentMode, 'scaleToFill');
  assert.equal(logo.$.image, 'SplashScreenLogo');
  assert.equal(logo.$.contentMode, 'scaleAspectFit');
  assert.equal(logo.rect[0].$.width, 144);
  const anchors = view.constraints[0].constraint;
  for (const edge of ['top', 'bottom', 'leading', 'trailing']) {
    assert.ok(
      anchors.some(
        ({ $: a }) =>
          a.firstItem === background.$.id &&
          a.firstAttribute === edge &&
          a.secondItem === view.$.id &&
          a.secondAttribute === edge
      )
    );
  }
  const imageSet = path.join(sourceRoot, 'Images.xcassets/LuciditySplashGradient.imageset');
  const contents = JSON.parse(await readFile(path.join(imageSet, 'Contents.json'), 'utf8'));
  assert.equal(contents.images[0].idiom, 'universal');
  assert.deepEqual(
    await readFile(path.join(imageSet, contents.images[0].filename)),
    await readFile(asset)
  );

  const storyboard = path.join(sourceRoot, 'SplashScreen.storyboard');
  const original = await readFile(storyboard, 'utf8');
  await render();
  assert.equal(
    await readFile(storyboard, 'utf8'),
    original,
    'Regeneration must not duplicate layers, resources, or constraints'
  );
});
