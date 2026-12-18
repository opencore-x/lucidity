(() => {
  function initialize() {
    const form = document.querySelector('#preview-form');
    const status = document.querySelector('#form-status');
    const button = form.querySelector('button[type="submit"]');
    const buttonLabel = button.textContent.trim();
    const email = form.elements.email;
    const fieldset = form.querySelector('fieldset');
    const legend = fieldset.querySelector('legend');
    const prompt = legend.textContent;
    const help = form.querySelector('#preview-help');
    const hint = help.textContent;
    const confirmation = document.querySelector('#confirmation');
    let pending = false;

    fieldset.addEventListener('change', () => {
      if (!fieldset.hasAttribute('aria-invalid')) return;
      fieldset.removeAttribute('aria-invalid');
      legend.textContent = prompt;
      status.textContent = '';
    });
    email.addEventListener('invalid', () => {
      email.setAttribute('aria-invalid', 'true');
      help.textContent = 'Enter a valid email address.';
    });
    email.addEventListener('input', () => {
      email.removeAttribute('aria-invalid');
      help.textContent = hint;
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (pending) return;
      const devices = [...fieldset.querySelectorAll('input:checked')];
      if (!devices.length) {
        fieldset.setAttribute('aria-invalid', 'true');
        legend.textContent = 'Choose at least one device to preview.';
        status.textContent = '';
        form.querySelector('input[name="platform"]').focus();
        return;
      }
      pending = true;
      const address = email.value.trim();
      const willingToTest = form.elements.willingToTest.checked;
      for (const control of form.elements) control.disabled = true;
      status.classList.remove('error');
      button.textContent = 'Joining…';
      form.setAttribute('aria-busy', 'true');
      status.textContent = 'Saving your request…';
      try {
        const response = await fetch('/early-preview', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: address,
            platforms: devices.map((device) => device.value),
            consent: true,
            willingToTest,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const result = await response.json();
        if (!response.ok)
          throw new Error(
            result.error || 'We couldn’t save your request. Please try again.',
          );
        status.textContent = result.message;
        if (confirmation) {
          const labels = devices.map((device) =>
            device.labels[0].textContent.trim(),
          );
          confirmation.querySelector('#confirmed-devices').textContent =
            new Intl.ListFormat('en').format(labels);
          confirmation.querySelector('#confirmed-email').textContent = address;
          document.querySelector('#signup').hidden = true;
          confirmation.hidden = false;
          confirmation.querySelector('h2').focus();
        }
        form.reset();
      } catch (error) {
        status.classList.add('error');
        status.textContent =
          error.name === 'TimeoutError' || error instanceof TypeError
            ? 'We couldn’t confirm your request. Check your connection and try again; submitting again is safe.'
            : error.message;
      } finally {
        pending = false;
        for (const control of form.elements) control.disabled = false;
        const failed = status.classList.contains('error');
        button.textContent = failed ? 'Try again' : buttonLabel;
        if (failed) button.focus();
        form.removeAttribute('aria-busy');
      }
    });
    button.disabled = false;
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
