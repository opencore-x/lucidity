const form = document.querySelector('#preview-form');
const status = document.querySelector('#form-status');

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const platforms = [
    ...form.querySelectorAll('input[name="platform"]:checked'),
  ];
  if (!platforms.length) {
    status.textContent = 'Choose at least one device to preview.';
    form.querySelector('input[name="platform"]').focus();
    return;
  }
  status.textContent = `Preview interaction complete for ${platforms.map((input) => input.value).join(', ')}. No email was saved and no invitation was sent.`;
});

form.querySelector('button[type="submit"]').disabled = false;
