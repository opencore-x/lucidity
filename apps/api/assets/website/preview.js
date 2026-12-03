(() => {
  function initialize() {
    const form = document.querySelector('#preview-form');
    const status = document.querySelector('#form-status');
    const button = form.querySelector('button[type="submit"]');
    const buttonLabel = button.textContent.trim();
    let pending = false;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (pending) return;
      const platforms = [
        ...form.querySelectorAll('input[name="platform"]:checked'),
      ].map((input) => input.value);
      if (!platforms.length) {
        status.textContent = 'Choose at least one device to preview.';
        form.querySelector('input[name="platform"]').focus();
        return;
      }
      pending = true;
      button.disabled = true;
      button.textContent = 'Joining…';
      form.setAttribute('aria-busy', 'true');
      status.textContent = 'Saving your request…';
      try {
        const response = await fetch('/early-preview', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: form.elements.email.value,
            platforms,
            consent: true,
            willingToTest: form.elements.willingToTest.checked,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const result = await response.json();
        if (!response.ok)
          throw new Error(
            result.error || 'We couldn’t save your request. Please try again.',
          );
        status.textContent = result.message;
        form.reset();
      } catch (error) {
        status.textContent =
          error.name === 'TimeoutError' || error instanceof TypeError
            ? 'We couldn’t confirm your request. Check your connection and try again; submitting again is safe.'
            : error.message;
      } finally {
        pending = false;
        button.disabled = false;
        button.textContent = buttonLabel;
        form.removeAttribute('aria-busy');
      }
    });
    button.disabled = false;
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
