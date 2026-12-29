/* Readable HTML commands remain available when JavaScript or clipboard access fails. */
document.querySelectorAll('[data-copy]').forEach(button => {
  button.addEventListener('click', async () => {
    const target = document.getElementById(button.dataset.copy);
    let feedback = document.getElementById(button.dataset.copyFeedback || '');
    if (!feedback) { feedback=document.createElement('p'); feedback.className='copy-feedback'; feedback.setAttribute('role','status'); feedback.setAttribute('aria-live','polite'); (button.closest('.code-block') || button.parentElement).append(feedback); }
    if (!target) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(target.textContent.trim());
      if (feedback) feedback.textContent = 'Copied to clipboard.';
      else { button.textContent = 'Copied'; button.setAttribute('aria-label', 'Copied to clipboard'); }
    } catch {
      if (feedback) feedback.textContent = 'Clipboard unavailable. Select and copy the command above.';
      else { button.textContent = 'Select and copy the code'; button.setAttribute('aria-label', 'Clipboard unavailable. Select and copy the code.'); }
    }
  });
});

// Preserve only the published campaign tuple. No cookies, arbitrary query
// forwarding or changes to links outside the two hosted entry points.
if (location.pathname === '/') {
  const query = new URLSearchParams(location.search);
  const campaign = 'ps_receipts_20261229';
  const expected = { utm_source: 'linkedin', utm_medium: 'organic_social', utm_campaign: campaign };
  if (Object.entries(expected).every(([key, value]) =>
    query.getAll(key).length === 1 && query.get(key) === value)) {
    for (const link of document.querySelectorAll('a[href]')) {
      const url = new URL(link.href, location.href);
      if (url.origin !== 'https://app.poststeward.com' || url.search ||
          !['/app', '/auth/login'].includes(url.pathname)) continue;
      url.searchParams.set('campaign', campaign);
      link.href = url.href;
    }
  }
}
