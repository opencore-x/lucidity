// Progressive enhancement: direct Mac links remain usable without JavaScript.
(() => {
  function enableDownloads() {
    const dialog = document.querySelector('#mac-download-dialog');
    if (!dialog || typeof dialog.showModal !== 'function') return;
    let opener;
    let backdropPress = false;
    const outside = (event) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };
    dialog.addEventListener('pointerdown', (event) => {
      backdropPress = event.target === dialog && outside(event);
    });
    dialog.addEventListener('click', (event) => {
      if (backdropPress && event.target === dialog && outside(event))
        dialog.close();
      backdropPress = false;
    });
    dialog.addEventListener('close', () => {
      document.documentElement.classList.remove('download-dialog-open');
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    });
    document.querySelectorAll('[data-mac-download]').forEach((button) => {
      button.addEventListener('click', () => {
        opener = button;
        dialog.showModal();
        document.documentElement.classList.add('download-dialog-open');
      });
      button.hidden = false;
    });
    document.querySelectorAll('.mac-download-fallback').forEach((links) => {
      links.hidden = true;
    });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', enableDownloads, {
      once: true,
    });
  else enableDownloads();
})();
