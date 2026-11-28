import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { desktopCapturer } from 'electron';

export async function checkWindowsChrome({ window, root, evaluate, until, click, key, menu }) {
  assert.equal(process.platform, 'win32', 'run native chrome acceptance on Windows');
  window.show(); window.focus();
  assert.equal(window.isMenuBarVisible(), false, 'no second native menu row');
  await until(`navigator.windowControlsOverlay?.visible === true`);
  const capture = async name => {
    const output = path.resolve(root, '../../.context/windows-chrome-check');
    await mkdir(output, { recursive: true });
    await writeFile(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG());
    const source = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1600, height: 1100 } }))
      .find(source => source.id === window.getMediaSourceId());
    if (source && !source.thumbnail.isEmpty()) await writeFile(path.join(output, name + '-native.png'), source.thumbnail.toPNG());
  };
  for (const zoom of [1, 1.3]) {
    window.webContents.setZoomFactor(zoom);
    await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const bounds = await evaluate(`(() => { const r=document.querySelector('.windows-titlebar nav').getBoundingClientRect(); const native=navigator.windowControlsOverlay.getTitlebarAreaRect(); return { right:r.right, bottom:r.bottom, available:native.width, height:native.height, workTop:document.querySelector('.workbench').getBoundingClientRect().top }; })()`);
    assert.ok(bounds.right <= bounds.available, 'menus leave native caption buttons clear');
    assert.ok(bounds.workTop + 0.5 >= bounds.height && bounds.workTop + 0.5 >= bounds.bottom, `workbench clears the combined title row: ${JSON.stringify(bounds)}`);
    await evaluate(`document.querySelector('.composer-editor').focus()`);
    await key('F10');
    await until(`document.activeElement?.textContent === 'File'`);
    await key('Right');
    await until(`document.activeElement?.textContent === 'Edit'`);
    assert.equal(await evaluate(`document.activeElement.textContent`), 'Edit');
    await key('Escape');
    assert.equal(await evaluate(`!!document.activeElement?.closest('.composer-editor')`), true, 'Escape restores the editor focus');
    for (const [index, id] of ['file', 'edit', 'view', 'window'].entries()) {
      const submenu = menu.getMenuItemById(`application-${id}`).submenu;
      let shown = false;
      submenu.once('menu-will-show', () => { shown = true; });
      if (index === 0) await key('F', ['alt']);
      else await click(`.windows-titlebar nav button:nth-child(${index + 1})`);
      for (let n = 0; n < 100 && !shown; n++) await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(shown, true, `${id} trigger opens the existing native submenu`);
      assert.equal(await evaluate(`!!document.activeElement?.closest('.composer-editor')`), true, 'native Edit actions retain their input target');
      submenu.closePopup(window);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await capture(`workbench-${zoom}`);
  }
  await click('.mode-more button'); await click('.mode-menu-item');
  await until(`!!document.querySelector('.settings-page[open] .windows-titlebar')`);
  await key('F10');
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.settings-page .windows-titlebar button')`), true, 'menus remain reachable in modal Settings');
  await capture('settings');
  await key('Escape');
  assert.equal(await evaluate(`!!document.querySelector('.settings-page[open]') && !document.activeElement?.closest('.windows-titlebar')`), true, 'Escape leaves the menu and restores focus inside Settings');
  await key('Escape');
  await until(`!document.querySelector('.settings-page[open]')`);
  window.maximize();
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(window.isMaximized(), true);
  await capture('maximized');
  window.unmaximize();
  console.log('PASS: native Windows controls overlay, combined menu row, 100%/130% layout, native popup, keyboard focus, Settings and maximized state.');
}
